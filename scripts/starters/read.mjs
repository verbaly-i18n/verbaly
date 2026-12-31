// how a built starter is read: as files, over http as a browser asks, and in a real browser
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { createRequire } from 'node:module';
import { delimiter, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL, URL } from 'node:url';
import { root, run } from '../tarballs.mjs';

// the cookie a language control writes in the browser, which every server integration reads
const { LOCALE_STORAGE_KEY } = await import(
  pathToFileURL(join(root, 'packages', 'core', 'dist', 'index.js')).href
);

const inRepo = (path) => resolve(path).toLowerCase().startsWith(root.toLowerCase());
// a new user's shell: run as `pnpm starters`, the repo's pnpm settings and bins would leak in
export const ENV = Object.fromEntries(
  Object.entries(process.env)
    .filter(([key]) => !/^(npm|pnpm)_/i.test(key))
    .map(([key, value]) =>
      /^path$/i.test(key)
        ? [
            key,
            value
              .split(delimiter)
              .filter((entry) => !inRepo(entry))
              .join(delimiter),
          ]
        : [key, value],
    ),
);
// a telemetry notice is noise in the log, and its request is not part of what we measure
Object.assign(ENV, {
  NEXT_TELEMETRY_DISABLED: '1',
  ASTRO_TELEMETRY_DISABLED: '1',
  NUXT_TELEMETRY_DISABLED: '1',
});

export class Failure extends Error {
  constructor(step, detail) {
    super(step);
    this.detail = detail;
  }
}

const PAINTED = { en: ['Welcome back', 'Hello Ada'], es: ['Bienvenido de nuevo', 'Hola Ada'] };

export function textOf(html) {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export function expectPainted(where, locale, page, extra = {}) {
  // a tag between two words reads as a space, so the words are compared without theirs
  const tight = (text) => text.replace(/\s+/g, '');
  const want = [...PAINTED[locale], ...(extra[locale] ?? [])];
  const lost = want.filter((text) => !tight(page.text).includes(tight(text)));
  if (lost.length > 0) {
    throw new Failure(`read ${where}`, `no "${lost.join('", "')}" in: ${page.text.slice(0, 600)}`);
  }
  if (page.lang !== undefined && page.lang !== locale) {
    throw new Failure(`read ${where}`, `the text is ${locale} but <html lang="${page.lang}">`);
  }
}

// the file of es a page asks for along with its script, in an app with no server or with one
function announcedIn(html) {
  const said = /data-language-files="([^"]+)"/.exec(html)?.[1];
  if (said) return JSON.parse(said.replaceAll('&quot;', '"')).files.es?.[0];
  return /<link rel="modulepreload" href="([^"]*\/es-[^"]*)"/.exec(html)?.[1];
}

// it has to be there, and hold that language: a wrong name is a download for nothing
async function expectAnnounced(where, html, read) {
  const file = announcedIn(html);
  if (!file) throw new Failure(`read ${where}`, 'the page never asks for the texts in es');
  const text = await read(file);
  if (!text.includes(PAINTED.es[0]))
    throw new Failure(`read ${where}`, `${file} has no "${PAINTED.es[0]}": ${text.slice(0, 300)}`);
}

const over = (url) => async (file) => (await fetch(new URL(file, url))).text();

// a built single-page app: no saved choice, the second language saved, and its language control
export async function spa(dir, extra) {
  const inDist = (file) => {
    const path = join(dir, 'dist', file);
    return existsSync(path) ? readFileSync(path, 'utf8') : 'no such file';
  };
  await expectAnnounced('index.html', inDist('index.html'), inDist);
  for (const [where, locale, flags] of [
    ['en, saved nothing', 'en', []],
    ['es, saved es', 'es', ['es']],
    ['es, after a click on the language control', 'es', ['--click']],
  ]) {
    const script = join(root, 'scripts', 'render-spa.mjs');
    const out = run('node', [script, join(dir, 'dist'), ...flags], root, { timeout: 60_000 });
    const page = JSON.parse(out);
    expectPainted(where, locale, page, extra);
    if (flags.includes('--click') && page.saved !== locale) {
      throw new Failure(`read ${where}`, `the choice saved is ${page.saved}, not ${locale}`);
    }
  }
  return 'en and es painted, and es after a click';
}

function freePort() {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

export function stop(child) {
  if (child.exitCode !== null) return;
  // a server can start workers of its own, and only the whole tree frees the port
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } catch {
      // it exited between the check and the kill
    }
  } else {
    child.kill('SIGTERM');
  }
}

// runs the app's own server while `visit` asks it, and hands over what the server printed
async function serving(dir, start, visit) {
  const port = await freePort();
  const child = spawn(process.execPath, start(port), {
    cwd: dir,
    env: { ...ENV, PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => (output += chunk));
  child.stderr.on('data', (chunk) => (output += chunk));
  const url = `http://localhost:${port}/`;
  try {
    const until = Date.now() + 90_000;
    for (;;) {
      if (child.exitCode !== null) throw new Failure('serve', output.slice(-1500));
      if (Date.now() > until) throw new Failure('serve', `no answer on ${url}\n${output}`);
      try {
        const response = await fetch(url, { redirect: 'manual' });
        await response.arrayBuffer();
        // a dev server answers 503 with a page of its own while it warms up
        if (response.status !== 503) break;
        await sleep(500);
      } catch {
        await sleep(500);
      }
    }
    return await visit(url, () => output);
  } finally {
    stop(child);
  }
}

// a server-rendered app, asked in each language the way a browser asks
export function server(start, { announces = false } = {}) {
  return (dir, extra) =>
    serving(dir, start, async (url, output) => {
      // the last asks the way a browser does after a language control saved its choice
      for (const [where, locale, headers] of [
        ['en, Accept-Language en', 'en', { 'accept-language': 'en' }],
        ['es, Accept-Language es', 'es', { 'accept-language': 'es' }],
        [
          'es, the saved choice over Accept-Language en',
          'es',
          { 'accept-language': 'en', cookie: `${LOCALE_STORAGE_KEY}=es` },
        ],
      ]) {
        const page = await ask(url, headers);
        if (page.status !== 200)
          throw new Failure(`read ${where}`, `${page.status}\n${output().slice(-3000)}`);
        expectPainted(where, locale, page, extra);
        if (announces && locale === 'es') await expectAnnounced(where, page.html, over(url));
      }
      return 'en and es rendered by the server, and es from the saved choice';
    });
}

// the html as it leaves the server, before any script runs
async function ask(url, headers = {}) {
  const response = await fetch(url, { headers });
  const html = await response.text();
  return {
    status: response.status,
    html,
    path: new URL(response.url).pathname,
    text: textOf(html),
    lang: /<html[^>]*\slang="([^"]*)"/.exec(html)?.[1],
  };
}

// pages written at build time, one per language
export function pages(files) {
  return (dir, extra) => {
    for (const [locale, file] of Object.entries(files)) {
      const html = readFileSync(join(dir, file), 'utf8');
      expectPainted(file, locale, { text: textOf(html) }, extra);
    }
    return 'en and es pages';
  };
}

// Playwright stays out of package.json: a matrix run installs its core here, and drives Chrome
let browsers;
export function useBrowser(folder) {
  run('npm', ['install', '--no-audit', '--no-fund', '--prefix', folder, 'playwright-core'], root, {
    env: ENV,
  });
  browsers = createRequire(join(folder, 'package.json'))('playwright-core');
}

export const launch = () =>
  browsers.chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'chrome' });

const trimmed = (path) => path.replace(/(.)\/$/, '$1');

// what the address does in each routing mode, for a visitor whose browser asks in en and in es
const ADDRESSES = {
  'no-prefix': { en: ['/', '/', 'en'], es: ['/', '/', 'es'], click: '/' },
  'prefix-except-source': { en: ['/', '/', 'en'], es: ['/', '/', 'en'], click: '/es' },
  'prefix-all': { en: ['/', '/en', 'en'], es: ['/', '/es', 'es'], click: '/es' },
};

// what a person does: open the page, change the language, reload, come back in another browser
export function visit(
  start,
  { routing = 'no-prefix', from, html = true, missing, then, announces = false } = {},
) {
  return (dir, extra) =>
    serving(dir, start, async (url, output) => {
      const { en, es, click } = { ...ADDRESSES[routing], ...from };
      const at = (path) => new URL(path, url).href;
      const server = (page, where) => {
        if (page.status !== 200)
          throw new Failure(`read ${where}`, `${page.status}\n${output().slice(-3000)}`);
      };
      if (html) {
        for (const [accept, [path, lands, locale]] of Object.entries({ en, es })) {
          const where = `${path} over http, Accept-Language ${accept}`;
          const page = await ask(at(path), { 'accept-language': accept });
          server(page, where);
          if (trimmed(page.path) !== lands)
            throw new Failure(`read ${where}`, `it landed on ${page.path}, not ${lands}`);
          expectPainted(where, locale, page, extra);
        }
        if (routing !== 'no-prefix') {
          const where = '/es over http, with en saved and asked';
          const headers = { 'accept-language': 'en', cookie: `${LOCALE_STORAGE_KEY}=en` };
          const page = await ask(at('/es'), headers);
          server(page, where);
          expectPainted(where, 'es', page, extra);
        }
        if (missing) {
          const page = await ask(at(missing));
          if (page.status !== 404)
            throw new Failure(`read ${missing}`, `it answered ${page.status}, not 404`);
        }
      }
      if (announces) {
        const path = routing === 'no-prefix' ? '/' : '/es';
        const page = await ask(at(path), { 'accept-language': 'es' });
        await expectAnnounced(`${path} for its language`, page.html, over(url));
      }
      const browser = await launch();
      try {
        for (const [accept, [path, lands, locale]] of Object.entries({ en, es })) {
          const { page, said, close } = await open(browser, accept);
          const where = `${path} in a browser that asks ${accept}`;
          await page.goto(at(path), { waitUntil: 'load' });
          await settled(page, where, locale, lands, extra, said);
          if (accept === 'en') {
            await page.click('[data-switch]');
            await settled(page, 'after a click on es', 'es', click, extra, said);
            await page.reload({ waitUntil: 'load' });
            await settled(page, 'after a reload', 'es', click, extra, said);
            if (then) await then(page, { at, settled, extra, said });
          }
          await close();
        }
      } finally {
        await browser.close();
      }
      const first = html ? 'the html translated, ' : '';
      return `${routing}: ${first}hydrated clean, es after a click and a reload`;
    });
}

export async function open(browser, accept) {
  const context = await browser.newContext({ locale: accept });
  const page = await context.newPage();
  const said = [];
  page.on('console', (message) => {
    // every browser asks for an icon the page never named
    if (message.location().url.endsWith('/favicon.ico')) return;
    if (['error', 'warning'].includes(message.type())) said.push(message.text());
  });
  page.on('pageerror', (error) => said.push(`uncaught ${error.message}`));
  page.on('response', (response) => {
    if (response.status() >= 400 && !response.url().endsWith('/favicon.ico'))
      said.push(`${response.status()} ${response.url()}`);
  });
  return { page, said, close: () => context.close() };
}

// the text, the language and the address hold still for half a second, with a quiet console
async function settled(page, where, locale, path, extra, said, noise) {
  const look = () =>
    page
      .evaluate(() => ({
        text: globalThis.document.body.innerText.replace(/\s+/g, ' ').trim(),
        lang: globalThis.document.documentElement.lang,
        link: globalThis.document.querySelector('a[href$="/terms"]')?.textContent,
      }))
      .catch(() => ({ text: '', lang: '' }));
  const until = Date.now() + 15_000;
  let problem;
  let still = 0;
  while (still < 5) {
    await sleep(100);
    const now = await look();
    try {
      expectPainted(where, locale, now, extra);
      const here = trimmed(new URL(page.url()).pathname);
      if (here !== path) throw new Failure(`read ${where}`, `the address is ${here}, not ${path}`);
      if (extra?.link && now.link !== extra.link[locale])
        throw new Failure(`read ${where}`, `the link reads "${now.link}"`);
      still += 1;
    } catch (error) {
      still = 0;
      problem = error;
      if (Date.now() > until) {
        throw new Failure(problem.message, [problem.detail, ...said].join('\n'));
      }
    }
  }
  if (noise) noise.push(...said.splice(0).map((line) => `${where}: ${line.slice(0, 600)}`));
  if (said.length > 0) throw new Failure(`console ${where}`, said.join('\n').slice(0, 3000));
}

// the dev server with a person at it: a new text, its translation, and (stays) with no reload
export function live(start, { file, from, to, routing = 'no-prefix', stays = true }) {
  return (dir, extra) =>
    serving(dir, start, async (url) => {
      const { en, click } = ADDRESSES[routing];
      const catalog = (locale) => join(dir, 'locales', `${locale}.json`);
      const read = (path) => JSON.parse(readFileSync(path, 'utf8'));
      // what the console says is told at the end, so one warning does not hide the next step
      const noise = [];
      const also = (locale, text) => ({ ...extra, [locale]: [...extra[locale], text] });
      const browser = await launch();
      try {
        const { page, said, close } = await open(browser, 'en');
        await page.goto(url, { waitUntil: 'load' });
        await settled(page, 'the dev server', en[2], en[1], extra, said, noise);
        // an edit before the page has hydrated breaks Svelte on its own, with no text of ours in it
        await sleep(2000);
        await page.evaluate(() => (globalThis.alive = true));
        const stayed = async (where) => {
          if (stays && !(await page.evaluate(() => globalThis.alive)))
            throw new Failure('keep the page', `it reloaded ${where}`);
        };

        const path = join(dir, file);
        const code = readFileSync(path, 'utf8');
        if (!code.includes(from)) throw new Failure('edit', `${file} has no "${from}"`);
        writeFileSync(path, code.replace(from, to));
        const fresh = also('en', 'Fresh news');
        await settled(page, 'after a text added in the code', 'en', en[1], fresh, said, noise);
        await stayed('for a text added in the code');
        const until = Date.now() + 15_000;
        let key;
        while (!key) {
          key = Object.entries(read(catalog('en'))).find(([, text]) => text === 'Fresh news')?.[0];
          if (!key && Date.now() > until)
            throw new Failure('live extraction', 'en.json never got "Fresh news"');
          await sleep(200);
        }
        const translate = (text) =>
          writeFileSync(
            catalog('es'),
            `${JSON.stringify({ ...read(catalog('es')), [key]: text }, null, 2)}\n`,
          );
        translate('Noticias frescas');
        // the save reloads the page, and a person does not click in the middle of that
        await sleep(1500);
        await page.click('[data-switch]');
        const first = also('es', 'Noticias frescas');
        await settled(page, 'in es, its translation saved', 'es', click, first, said, noise);
        await stayed('for a translation saved');
        translate('Noticias de hoy');
        const second = also('es', 'Noticias de hoy');
        await settled(
          page,
          'after the translation changed on disk',
          'es',
          click,
          second,
          said,
          noise,
        );
        await stayed('for a translation that changed');
        await page.reload({ waitUntil: 'load' });
        await settled(page, 'after a reload', 'es', click, second, said, noise);
        await close();
        if (noise.length > 0) throw new Failure('console of the dev server', noise.join('\n'));
      } finally {
        await browser.close();
      }
      return 'dev: a new text painted and extracted, its translation painted, and again on a save';
    });
}
