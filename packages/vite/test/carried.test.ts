import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type Rolldown } from 'vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import verbalyPlugin from '../src/index';

// real builds, run as they ship: what a page downloads is decided by the bundler, not by us
const BUILD_TIMEOUT = 60_000;
const core = fileURLToPath(new URL('../../core/src/index.ts', import.meta.url));
const alias = [{ find: /^verbaly$/, replacement: core }];

const MAIN = `import { t, verbaly, setLocale, loadMessages } from 'verbaly/app';
const out = { start: t\`Welcome\`, key: t('nav.home') };
const about = await import('./about.js');
out.about = about.view('Ana', 2);
await setLocale('es');
out.es = [t\`Welcome\`, about.view('Ana', 2), t('nav.home')];
await setLocale('en');
out.back = t\`Welcome\`;
out.whole = Object.values(await loadMessages('en')).sort();
// a key somebody builds at run time is not in the page: the whole catalog comes for it
const key = Object.entries(await loadMessages('en')).find(([, text]) => text === 'Welcome')[0];
const painted = new Promise((done) => verbaly.subscribe(done));
out.dynamic = [verbaly.t([key].join('')), (await painted, verbaly.t([key].join('')))];
// and so do the formats of a text that no message had
verbaly.addMessages('en', { late: '{n:currency/USD}' });
const again = new Promise((done) => verbaly.subscribe(done));
out.late = [t('late', { n: 5 }), (await again, t('late', { n: 5 }))];
console.log(JSON.stringify(out));
`;
const ABOUT = `import { t } from 'verbaly/app';
export const view = (name, n) => t\`About \${name}: {\${n} | one: # page | other: # pages}\`;
`;
const ES: Record<string, string> = {
  Welcome: 'Bienvenida',
  'About {name}: {n | one: # page | other: # pages}':
    'Sobre {name}: {n | one: # página | other: # páginas}',
};

async function app(
  options: Parameters<typeof verbalyPlugin>[0] = {},
  ssr = false,
  main = MAIN,
): Promise<{ root: string; first: string; chunk: (name: string) => string; all: string }> {
  const root = mkdtempSync(join(tmpdir(), 'verbaly-carried-'));
  mkdirSync(join(root, 'locales'));
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'package.json'), '{ "type": "module" }');
  writeFileSync(join(root, 'verbaly.config.json'), JSON.stringify({ sourceLocale: 'en' }));
  writeFileSync(join(root, 'src', 'main.js'), main);
  writeFileSync(join(root, 'src', 'about.js'), ABOUT);
  const { stableKey } = await import('@verbaly/compiler');
  const es = Object.entries(ES).map(([text, translated]) => [stableKey(text), translated]);
  const locales = {
    en: { 'nav.home': 'Home' },
    es: { 'nav.home': 'Inicio', ...Object.fromEntries(es) },
  };
  for (const [locale, catalog] of Object.entries(locales)) {
    writeFileSync(join(root, 'locales', `${locale}.json`), JSON.stringify(catalog));
  }
  const { output } = (await build({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [verbalyPlugin(options)],
    resolve: { alias },
    build: {
      target: 'esnext',
      ssr: ssr && 'src/main.js',
      modulePreload: false,
      outDir: 'dist',
      minify: false,
      rolldownOptions: {
        input: 'src/main.js',
        output: { entryFileNames: '[name].js', chunkFileNames: '[name].js' },
      },
    },
    ssr: { noExternal: true },
  })) as Rolldown.RolldownOutput;
  const chunks = new Map(
    output.flatMap((file) => (file.type === 'chunk' ? [[file.fileName, file] as const] : [])),
  );
  // what the page loads before anyone moves: the entry and all it imports at once
  const first = new Set(['main.js']);
  for (const name of first) for (const next of chunks.get(name)!.imports) first.add(next);
  return {
    root,
    first: [...first].map((name) => chunks.get(name)!.code).join('\n'),
    chunk: (name) => chunks.get(name)?.code ?? '',
    all: [...chunks.keys()].sort().join(' '),
  };
}

const run = (root: string): Record<string, unknown> =>
  JSON.parse(execFileSync(process.execPath, [join(root, 'dist', 'main.js')], { encoding: 'utf8' }));

// the languages the app of this test asked for, each marked where its module starts
function asked(root: string): string[] {
  const out: string[] = [];
  for (const locale of ['en', 'es']) {
    const file = join(root, 'dist', `${locale}.js`);
    writeFileSync(file, `console.error('asked ${locale}');\n${readFileSync(file, 'utf8')}`);
  }
  const { stderr } = spawnSync(process.execPath, [join(root, 'dist', 'main.js')], {
    encoding: 'utf8',
  });
  for (const [, locale] of stderr.matchAll(/asked (\w+)/g)) out.push(locale!);
  return out;
}

describe('a build where each text travels with the code that shows it', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it(
    'gives each screen its own texts, and the page none of the others',
    async () => {
      const { first, chunk, all } = await app();
      expect(first).toContain('"Welcome"');
      expect(first).toMatch(/"nav\.home":\s*"Home"/);
      expect(first).not.toContain('About {name}');
      expect(chunk('about.js')).toContain('About {name}');
      // the whole of both languages and the formats nobody used, each in a file no page asks for
      expect(all).toMatch(/\ben\.js/);
      expect(all).toMatch(/\bes\.js/);
      expect(all).toMatch(/\bformats\.js/);
      expect(first).not.toContain('dateStyle');
      expect(first).not.toContain('maximumFractionDigits');
    },
    BUILD_TIMEOUT,
  );

  it(
    'reads every text, in both languages, by its text, its key or a key made at run time',
    async () => {
      const { root } = await app();
      expect(run(root)).toEqual({
        start: 'Welcome',
        key: 'Home',
        about: 'About Ana: 2 pages',
        es: ['Bienvenida', 'Sobre Ana: 2 páginas', 'Inicio'],
        back: 'Welcome',
        whole: ['About {name}: {n | one: # page | other: # pages}', 'Home', 'Welcome'],
        dynamic: [expect.stringMatching(/^[\w-]{8}$/), 'Welcome'],
        late: ['5', '$5.00'],
      });
    },
    BUILD_TIMEOUT,
  );

  it(
    'never asks for the source on behalf of somebody who reads another language',
    async () => {
      const { root } = await app(
        {},
        false,
        `import { t, setLocale } from 'verbaly/app';
await setLocale('es');
console.log(t\`Welcome\`, t('nav.home'), (await import('./about.js')).view('Ana', 2));
`,
      );
      expect(asked(root)).toEqual(['es']);
    },
    BUILD_TIMEOUT,
  );

  it(
    'leaves a server its whole catalog, its formats, and calls with no text beside them',
    async () => {
      const { first } = await app({}, true);
      expect(first).toContain('dateStyle');
      expect(first).toContain('sharedCatalog(');
      expect(first).toMatch(/start: t\("[\w-]{8}"\)/);
      expect(first).toContain('About {name}');
    },
    BUILD_TIMEOUT,
  );

  it(
    'writes no text into a call where the pages of render bring theirs',
    async () => {
      const { chunk } = await app({ render: { inlineCatalog: true } });
      expect(chunk('main.js')).toMatch(/start: t\("[\w-]{8}"\)/);
      expect(chunk('about.js')).not.toContain('About {name}');
    },
    BUILD_TIMEOUT,
  );
});
