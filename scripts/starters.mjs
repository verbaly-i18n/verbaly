// the official starters, README by README: create, install, wire, write, translate, build, read
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { HOSTS, TRANSLATIONS } from './starters/hosts.mjs';
import { CELLS } from './starters/matrix.mjs';
import { ENV, Failure, useBrowser } from './starters/read.mjs';
import { pack, root, tryRun } from './tarballs.mjs';

// the packages a starter installs, by folder
const PACKAGES = [
  'core',
  'compiler',
  'vite',
  'unplugin',
  'react',
  'vue',
  'svelte',
  'sveltekit',
  'next',
  'nuxt',
  'astro',
  'mcp',
  'studio',
];
const npmName = (folder) => (folder === 'core' ? 'verbaly' : `@verbaly/${folder}`);
const STEP_TIMEOUT = 10 * 60_000;

// a flat key of pnpm-workspace.yaml, joined with what the starter already wrote there
function addToMap(file, key, entries) {
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  const rows = entries.map(([name, value]) => `  '${name}': ${value}`).join('\n');
  const head = new RegExp(`^${key}:[ \\t]*$`, 'm');
  // a key written inline is one this joiner cannot extend, and a second one breaks the file
  if (!head.test(text) && new RegExp(`^${key}:`, 'm').test(text)) {
    throw new Failure('starter install', `pnpm-workspace.yaml writes ${key} inline: ${text}`);
  }
  const next = head.test(text)
    ? text.replace(head, `${key}:\n${rows}`)
    : `${text}${text && !text.endsWith('\n') ? '\n' : ''}${key}:\n${rows}\n`;
  writeFileSync(file, next);
}

const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

function versionOf(dir, name) {
  const file = join(dir, 'node_modules', ...name.split('/'), 'package.json');
  return existsSync(file) ? readJson(file).version : 'missing';
}

// an older version of what the starter asks for, where the starter asks for it
function pinVersions(dir, pin) {
  const file = join(dir, 'package.json');
  const pkg = readJson(file);
  for (const [name, range] of Object.entries(pin)) {
    const list = ['dependencies', 'devDependencies'].find((key) => pkg[key]?.[name]);
    if (!list) throw new Failure('pin', `the starter does not ask for ${name}`);
    pkg[list][name] = range;
  }
  writeJson(file, pkg);
}

async function check(name, host, work, tarballs) {
  const base = join(work, name.replaceAll('/', '-'));
  mkdirSync(base);
  const dir = join(base, 'app');
  const log = join(base, 'starters.log');
  const npm = host.pm === 'npm';
  const step = (label, cmd, args, cwd = dir) => {
    appendFileSync(log, `\n$ ${[cmd, ...args].join(' ')}\n`);
    // a warning goes to stderr, and a step that ends well would lose it
    const result = tryRun(cmd, [...args, '2>&1'], cwd, { env: ENV, timeout: STEP_TIMEOUT });
    appendFileSync(log, result.out);
    if (!result.ok) throw new Failure(label, result.out.split(/\r?\n/).slice(-25).join('\n'));
    return result.out;
  };
  const verbaly = (...args) => step(`verbaly ${args[0]}`, 'npx', ['--no', 'verbaly', ...args]);
  const file = (folder) => `file:${tarballs[folder].replaceAll('\\', '/')}`;

  if (host.create) {
    step('create', 'npx', ['-y', ...host.create, ...host.createFlags], base);
  } else {
    mkdirSync(dir);
    host.scaffold(dir);
  }
  if (host.pin || asked) pinVersions(dir, { ...host.pin, ...asked });

  const tools = ['@verbaly/compiler', ...(host.addDev ?? [])];
  const ours = [...host.add, ...tools];
  const folderOf = (pkg) => PACKAGES.find((folder) => npmName(folder) === pkg);
  let approved = [];
  if (npm) {
    step('starter install', 'npm', ['install', '--no-audit', '--no-fund']);
    // npm takes an override of a direct dependency only as the same spec, written as $name
    const pkg = readJson(join(dir, 'package.json'));
    pkg.dependencies = { ...pkg.dependencies };
    pkg.devDependencies = { ...pkg.devDependencies, '@verbaly/compiler': file('compiler') };
    for (const name of host.add) pkg.dependencies[name] = file(folderOf(name));
    pkg.overrides = Object.fromEntries(
      PACKAGES.map((folder) => [
        npmName(folder),
        ours.includes(npmName(folder)) ? `$${npmName(folder)}` : file(folder),
      ]),
    );
    writeJson(join(dir, 'package.json'), pkg);
    step('add', 'npm', ['install', '--no-audit', '--no-fund']);
    const { packages } = readJson(join(dir, 'package-lock.json'));
    const foreign = Object.entries(packages).filter(
      ([path, { resolved }]) =>
        /node_modules\/(@verbaly\/[\w-]+|verbaly)$/.test(path) && !resolved?.startsWith('file:'),
    );
    if (foreign.length > 0) throw new Failure('add', `not this build: ${foreign.map(([p]) => p)}`);
  } else {
    // pnpm resolves the version we have not published from the tarballs, nested ones included
    const workspace = join(dir, 'pnpm-workspace.yaml');
    addToMap(
      workspace,
      'overrides',
      PACKAGES.map((folder) => [npmName(folder), `'${file(folder)}'`]),
    );
    if (host.deps) tryRun('pnpm', ['add', ...host.deps], dir, { env: ENV, timeout: STEP_TIMEOUT });
    if (host.devDeps)
      tryRun('pnpm', ['add', '-D', ...host.devDeps], dir, { env: ENV, timeout: STEP_TIMEOUT });
    // the starter's own build scripts are the starter's to approve, and they come before ours
    const first = tryRun('pnpm', ['install'], dir, { env: ENV, timeout: STEP_TIMEOUT });
    appendFileSync(log, `\n$ pnpm install\n${first.out}`);
    const ignored = /Ignored build scripts: ([^\r\n]+)/.exec(first.out)?.[1];
    approved = ignored
      ? [...new Set(ignored.split(/,\s*/).map((spec) => spec.replace(/(.)@.*$/, '$1')))]
      : [];
    if (!first.ok && approved.length === 0) throw new Failure('starter install', first.out);
    if (approved.length > 0) {
      addToMap(
        workspace,
        'allowBuilds',
        approved.map((pkg) => [pkg, 'true']),
      );
      step('starter install', 'pnpm', ['install']);
    }
    // pnpm stops on a build script nobody approved, and the starter's are approved by now
    for (const [label, args] of [
      ['add', ['add', ...host.add.map((pkg) => tarballs[folderOf(pkg)])]],
      ['add -D', ['add', '-D', ...tools.map((pkg) => tarballs[folderOf(pkg)])]],
    ]) {
      try {
        step(label, 'pnpm', args);
      } catch (error) {
        if (!/Ignored build scripts/.test(error.detail)) throw error;
        const brought = 'a Verbaly package brought a build script the user has to approve';
        throw new Failure(label, `${brought}\n${error.detail}`);
      }
    }
  }
  const stale = ours.filter((pkg) => versionOf(dir, pkg) !== VERSION);
  if (stale.length > 0) {
    throw new Failure('add', `not this build: ${stale.map((p) => `${p} ${versionOf(dir, p)}`)}`);
  }

  verbaly('init', '--source', 'en', '--locales', 'en,es');
  host.wire?.(dir);
  for (const path of host.clear ?? []) rmSync(join(dir, path));
  for (const [path, content] of Object.entries(host.files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  for (const folder of host.pages ?? []) {
    cpSync(join(root, 'scripts', 'starters', 'pages', folder), dir, { recursive: true });
  }
  for (const [from, to] of host.move ?? []) renameSync(join(dir, from), join(dir, to));
  for (const path of host.drop ?? []) rmSync(join(dir, path));
  host.after?.(dir);
  if (host.config) {
    const config = { sourceLocale: 'en', locales: ['en', 'es'], ...host.config };
    const path = readdirSync(dir).find((entry) => /^verbaly\.config\./.test(entry));
    writeFileSync(join(dir, path), `export default ${JSON.stringify(config, null, 2)};\n`);
  }

  // the texts a person writes by hand, and then the translator's half
  const catalogs = ['en', 'es'].map((locale) => join(dir, 'locales', `${locale}.json`));
  const handwritten = Object.entries(host.catalog ?? {});
  if (handwritten.length > 0) {
    const source = existsSync(catalogs[0]) ? readJson(catalogs[0]) : {};
    writeJson(catalogs[0], {
      ...source,
      ...Object.fromEntries(handwritten.map(([key, [text]]) => [key, text])),
    });
  }
  verbaly('extract');
  const [source, target] = catalogs.map(readJson);
  for (const [key, text] of Object.entries(source)) {
    if (Object.hasOwn(TRANSLATIONS, text)) target[key] = TRANSLATIONS[text];
  }
  for (const [key, [, text]] of handwritten) target[key] = text;
  writeJson(catalogs[1], target);
  verbaly('check');

  const read = [];
  for (const build of host.builds) {
    for (const [cmd, ...args] of build.steps) step(args.join(' '), cmd, args);
    const said = await host.read(dir, host.painted);
    read.push(build.label ? `${build.label}: ${said}` : said);
  }
  const versions = host.show.map((pkg) => `${pkg} ${versionOf(dir, pkg)}`).join(', ');
  const builds =
    approved.length > 0 ? `, the starter's builds approved: ${approved.join(', ')}` : '';
  return `${versions}${builds} · init, extract, check · ${read.join(' · ')}`;
}

// what the person at the terminal would have read: our own lines, and any warning of the tools
function heard(work, name) {
  const log = join(work, name.replaceAll('/', '-'), 'starters.log');
  if (!existsSync(log)) return [];
  const text = stripVTControlCharacters(readFileSync(log, 'utf8'));
  return [...new Set(text.split(/\r?\n/).filter((line) => /\[verbaly\]|warn/i.test(line)))];
}

const USAGE = `pnpm starters [host ...]            each framework's starter as it is today
pnpm starters --matrix [cell ...]   the versions and modes we support, read in a real browser

--tarballs <folder>   the packages of a build, instead of this checkout's dist
--report <file>       add each result to the file, a line of JSON each
--pin <name@version>  another version of something the starter asks for, to find where it broke
--keep                leave every folder where it is
BROWSER_CHANNEL       the browser --matrix drives (chrome)`;

const args = process.argv.slice(2);
if (args.includes('--help')) {
  console.log(USAGE);
  process.exit(0);
}
const valueOf = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : undefined);
const keepAll = args.includes('--keep');
const matrix = args.includes('--matrix');
// a release passes the canonical build's tarballs instead of packing this checkout's dist
const given = valueOf('--tarballs');
const report = valueOf('--report');
const asked = valueOf('--pin') && Object.fromEntries([valueOf('--pin').split(/(?<=.)@/)]);
const requested = args.filter(
  (arg, i) => !arg.startsWith('-') && !['--tarballs', '--report', '--pin'].includes(args[i - 1]),
);
const known = matrix ? CELLS : HOSTS;
// `next` names every cell of that host
const matching = (wanted) =>
  Object.keys(known).filter((name) => name === wanted || name.startsWith(`${wanted}/`));
const unknown = requested.filter((name) => matching(name).length === 0);
if (unknown.length > 0) {
  console.log(`[verbaly] no starter named ${unknown.join(', ')}: ${Object.keys(known).join(', ')}`);
  process.exit(1);
}
const names = requested.length > 0 ? [...new Set(requested.flatMap(matching))] : Object.keys(known);

// the version under test is the one in the tarballs, so a published one can be measured too
const found = given
  ? readdirSync(given)
      .map((file) => /^verbaly-(\d+\.\d+\.\d+\S*)\.tgz$/.exec(file)?.[1])
      .filter(Boolean)
  : [readJson(join(root, 'packages', 'core', 'package.json')).version];
if (found.length !== 1) {
  throw new Error(`${given} needs exactly one verbaly-<version>.tgz, found ${found.length}`);
}
const VERSION = found[0];

const work = mkdtempSync(join(tmpdir(), 'verbaly-starters-'));
function packed(folder) {
  const tarballs = {};
  for (const name of PACKAGES) {
    const file = join(folder, `verbaly-${name === 'core' ? '' : `${name}-`}${VERSION}.tgz`);
    if (!existsSync(file)) throw new Error(`no ${file}: pass the folder the build packed into`);
    tarballs[name] = file;
  }
  return tarballs;
}
const tarballs = given ? packed(given) : pack(join(work, 'tarballs'), PACKAGES);
if (matrix) useBrowser(join(work, 'browser'));
const from = given ? `the tarballs in ${given}` : 'this checkout';
console.log(`[verbaly] starters, ${VERSION} from ${from}: ${names.join(', ')}\n`);

let failed = false;
const began = Date.now();
for (const name of names) {
  const start = Date.now();
  const seconds = () => Math.round((Date.now() - start) / 1000);
  const result = { name, ok: true, seconds: 0, said: '' };
  try {
    result.said = await check(name, known[name], work, tarballs);
    console.log(`✓ ${name} (${seconds()} s): ${result.said}`);
  } catch (error) {
    failed = true;
    result.ok = false;
    const step = error instanceof Failure ? `${error.message} failed` : 'the check broke';
    const detail = `${error instanceof Failure ? error.detail : error.stack}`;
    result.said = `${step}\n${detail}`;
    console.log(`✗ ${name} (${seconds()} s): ${step}`);
    console.log(detail.replace(/^/gm, '    '));
    console.log(`    kept: ${join(work, name.replaceAll('/', '-'))}`);
  }
  result.seconds = seconds();
  if (report)
    appendFileSync(report, `${JSON.stringify({ ...result, heard: heard(work, name) })}\n`);
  if (result.ok && !keepAll) {
    rmSync(join(work, name.replaceAll('/', '-')), { recursive: true, force: true });
  }
}

console.log(`\n[verbaly] ${Math.round((Date.now() - began) / 1000)} s in all`);
if (!failed && !keepAll) rmSync(work, { recursive: true, force: true });
if (failed) process.exit(1);
console.log('[verbaly] starters ✓');
