// the cycle without a person at the keyboard: translator files, the MCP server and Studio
import { spawn } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { tryRun } from '../tarballs.mjs';
import { ENV, Failure, launch, open, stop } from './read.mjs';

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

function cli(dir, args, env = ENV) {
  const result = tryRun('npx', ['--no', 'verbaly', ...args], dir, { env, timeout: 60_000 });
  if (!result.ok) throw new Failure(`verbaly ${args.join(' ')}`, result.out);
  return result.out;
}

// what a translator's tool does with the file: the target beside each source
const FILLED = {
  xliff: (text, target) =>
    text.replace(/<unit id="([^"]+)"[\s\S]*?<\/unit>/g, (unit, id) => {
      const to = target(id).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
      return /<target>[\s\S]*<\/target>|<target\s*\/>/.test(unit)
        ? unit.replace(/<target>[\s\S]*<\/target>|<target\s*\/>/, () => `<target>${to}</target>`)
        : unit.replace(/<\/source>/, (end) => `${end}<target>${to}</target>`);
    }),
  csv: (text, target) => {
    const [head, ...rows] = text.trim().split(/\r?\n/);
    const columns = head.split(',');
    const filled = rows.map((row) => {
      const cells = [...row.matchAll(/("(?:[^"]|"")*"|[^,]*)(?:,|$)/g)].map(([, value]) => value);
      const key = cells[0].replace(/^"|"$/g, '');
      cells[columns.indexOf('target')] = `"${target(key).replaceAll('"', '""')}"`;
      return cells.slice(0, columns.length).join(',');
    });
    return `${[head, ...filled].join('\n')}\n`;
  },
  po: (text, target) =>
    text.replace(
      /msgctxt "([^"]+)"\r?\n(msgid [\s\S]*?)msgstr ""/g,
      (_, key, id) =>
        `msgctxt "${key}"\n${id}msgstr "${target(key).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`,
    ),
};

function exchange(dir) {
  const es = join(dir, 'locales', 'es.json');
  const done = readJson(es);
  for (const [format, fill] of Object.entries(FILLED)) {
    writeJson(es, {});
    cli(dir, ['export', '--format', format, '--missing']);
    const folder = join(dir, 'verbaly-export');
    const file = readdirSync(folder).find((name) => name.startsWith('es.'));
    const path = join(folder, file);
    writeFileSync(
      path,
      fill(readFileSync(path, 'utf8'), (key) => done[key]),
    );
    cli(dir, ['import', `verbaly-export/${file}`]);
    const lost = Object.keys(done).filter((key) => readJson(es)[key] !== done[key]);
    if (lost.length > 0) {
      const says = lost.map((key) => `${key}: "${readJson(es)[key]}", not "${done[key]}"`);
      throw new Failure(`import ${format}`, says.join('\n'));
    }
    cli(dir, ['check']);
    writeJson(es, done);
  }
}

// the server over stdio, as an agent's client speaks to it
async function mcp(dir) {
  const bin = join('node_modules', '@verbaly', 'mcp', 'dist', 'cli.js');
  const child = spawn(process.execPath, [bin], { cwd: dir, env: ENV });
  let errors = '';
  child.stderr.on('data', (chunk) => (errors += chunk));
  const waiting = new Map();
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    const rows = buffer.split('\n');
    buffer = rows.pop();
    for (const row of rows.filter(Boolean)) {
      const message = JSON.parse(row);
      waiting.get(message.id)?.(message);
    }
  });
  let last = 0;
  const send = (method, params) =>
    Promise.race([
      new Promise((resolve) => {
        waiting.set(++last, resolve);
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: last, method, params })}\n`);
      }),
      sleep(60_000).then(() => {
        throw new Failure(`mcp ${method}`, `no answer\n${errors}`);
      }),
    ]);
  const call = async (name, input = {}) => {
    const { result, error } = await send('tools/call', { name, arguments: input });
    if (error || result.isError) {
      throw new Failure(`mcp ${name}`, JSON.stringify(error ?? result.content));
    }
    return result.structuredContent;
  };
  const es = join(dir, 'locales', 'es.json');
  const done = readJson(es);
  try {
    await send('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'starters', version: '0' },
    });
    child.stdin.write(
      `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`,
    );
    writeJson(es, {});
    await call('verbaly_extract');
    const { missing } = await call('verbaly_missing');
    const count = Object.keys(done).length;
    if (missing.length !== count)
      throw new Failure('mcp verbaly_missing', `${missing.length} texts, not ${count}`);
    const entries = missing.map(({ key }) => ({ key, text: done[key] }));
    const { written } = await call('verbaly_write_drafts', { locale: 'es', entries });
    if (written.length !== count) throw new Failure('mcp verbaly_write_drafts', `${written}`);
    const { total } = await call('verbaly_drafts');
    if (total !== count) throw new Failure('mcp verbaly_drafts', `${total} drafts, not ${count}`);
    const doctor = await call('verbaly_doctor');
    if (!doctor.ok) throw new Failure('mcp verbaly_doctor', JSON.stringify(doctor.entries));
    return count;
  } finally {
    child.kill();
  }
}

// the person's half: Studio keeps its address from an agent, and only a person approves here
const PERSON = Object.fromEntries(
  Object.entries(ENV).filter(
    ([key]) => !/^(AI_AGENT|CLAUDECODE|CODEX_|GEMINI_CLI)|_AGENT$/.test(key),
  ),
);

// Studio on the drafts the agent left: the panel opens clean and shows them
async function studio(dir, drafts) {
  const bin = join('node_modules', '@verbaly', 'studio', 'dist', 'cli.js');
  const child = spawn(process.execPath, [bin, '--port', '0'], { cwd: dir, env: PERSON });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  try {
    const until = Date.now() + 30_000;
    while (!output.includes('Ctrl+C to stop')) {
      if (Date.now() > until) throw new Failure('studio', output);
      await sleep(200);
    }
    // a draft is said as unread, or as worth a look when a signal points at it
    const said = [...output.matchAll(/(\d+) (?:is |are )?(?:unread|worth a look)/g)];
    if (said.reduce((sum, [, n]) => sum + Number(n), 0) !== drafts)
      throw new Failure('studio', output);
    const browser = await launch();
    try {
      const { page, said } = await open(browser, 'en');
      await page.goto(/http:\S+/.exec(output)[0], { waitUntil: 'load' });
      await page.waitForFunction(() => globalThis.document.body.innerText.length > 200);
      await sleep(1000);
      if (said.length > 0) throw new Failure('studio console', said.join('\n'));
    } finally {
      await browser.close();
    }
  } finally {
    stop(child);
  }
}

export async function agent(dir) {
  exchange(dir);
  const drafts = await mcp(dir);
  await studio(dir, drafts);
  cli(dir, ['review', '--approve', '--locale', 'es'], PERSON);
  cli(dir, ['check']);
  return `xliff, csv and po there and back, ${drafts} drafts by the MCP server, read in Studio, approved`;
}
