import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInNewContext } from 'node:vm';
import { createHash } from 'node:crypto';
import { stableKey } from '@verbaly/compiler';
import { build, createServer, type InlineConfig, type Rolldown } from 'vite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import verbalyPlugin from '../src/index';

// real builds: what a page asks for is in the html they write, and the names come from the bundler
const BUILD_TIMEOUT = 60_000;
const core = fileURLToPath(new URL('../../core/src/index.ts', import.meta.url));
const HTML = `<!doctype html>
<html lang="en">
  <head>
    <!-- the app -->
    <meta charset="utf-8" />
    <title>x</title>
    <link rel="stylesheet" href="/src/app.css" />
  </head>
  <body><script type="module" src="/src/main.js"></script></body>
</html>
`;

interface Options {
  config?: Record<string, unknown>;
  vite?: InlineConfig;
  main?: string;
  pkg?: Record<string, unknown>;
  html?: Record<string, string>;
}

async function app({ config, vite, main, pkg, html }: Options = {}) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'verbaly-announce-'));
  const put = (file: string, text: string): void => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  const locales = { sourceLocale: 'en', locales: ['en', 'es', 'pt', 'pt-BR'] };
  put('package.json', JSON.stringify({ type: 'module', ...pkg }));
  put('verbaly.config.json', JSON.stringify({ ...locales, ...config }));
  put('src/app.css', 'h1 { color: red }');
  put(
    'src/main.js',
    main ?? "import { t } from 'verbaly/app';\ndocument.title = t`Welcome`;\nexport {};\n",
  );
  for (const [file, text] of Object.entries(html ?? { 'index.html': HTML })) put(file, text);
  const texts = { es: 'Bienvenida', pt: 'Bem-vindo', 'pt-BR': 'Boas-vindas' };
  put('locales/en.json', '{}');
  for (const [locale, text] of Object.entries(texts)) {
    put(`locales/${locale}.json`, JSON.stringify({ [stableKey('Welcome')]: text }));
  }
  const { output } = (await build({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [verbalyPlugin()],
    resolve: { alias: [{ find: /^verbaly$/, replacement: core }] },
    ...vite,
  })) as Rolldown.RolldownOutput;
  const files = output.map((file) => file.fileName);
  const read = (file: string): string => readFileSync(join(root, 'dist', file), 'utf8');
  const [first = ''] = Object.keys(html ?? { 'index.html': HTML });
  return { root, files, read, page: first && read(first) };
}

const SCRIPT = /<script data-language-files="([^"]*)"[^>]*>([^<]*)<\/script>/;

// runs what the page carries as a browser does, and says what it asked for
function asks(page: string, visit: { choice?: string; path?: string } = {}): string[] {
  const [, data, code] = SCRIPT.exec(page)!;
  const asked: { rel?: string; href?: string }[] = [];
  runInNewContext(code!, {
    JSON,
    location: { pathname: visit.path ?? '/' },
    localStorage: { getItem: (key: string) => (key === 'verbaly-locale' ? visit.choice : null) },
    document: {
      currentScript: { getAttribute: () => data!.replaceAll('&quot;', '"') },
      createElement: () => ({}),
      head: { appendChild: (link: object) => asked.push(link) },
    },
  });
  expect(asked.every((link) => link.rel === 'modulepreload')).toBe(true);
  return asked.map((link) => link.href!);
}

describe('a page that asks for its language along with its script', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it(
    'asks for the language a visitor chose, in files the build wrote',
    async () => {
      const { page, files, read } = await app();
      const [es] = asks(page, { choice: 'es' });
      expect(files).toContain(es!.slice(1));
      expect(read(es!.slice(1))).toContain('Bienvenida');
      // pt-BR falls back to pt, and the page reads both
      const wide = asks(page, { choice: 'pt-BR' }).map((file) => read(file.slice(1)));
      expect(wide).toHaveLength(2);
      expect(wide[0]).toContain('Boas-vindas');
      expect(wide[1]).toContain('Bem-vindo');
    },
    BUILD_TIMEOUT,
  );

  it(
    'asks for nothing with no choice, in the source language or for a name every object has',
    async () => {
      const { page } = await app();
      for (const choice of [undefined, 'en', 'fr', 'constructor', '__proto__']) {
        expect(asks(page, { choice })).toEqual([]);
      }
    },
    BUILD_TIMEOUT,
  );

  it(
    'goes after the charset and before a stylesheet, which holds a script back',
    async () => {
      const { page } = await app();
      const at = page.indexOf('data-language-files');
      expect(at).toBeGreaterThan(page.indexOf('charset'));
      expect(at).toBeLessThan(page.indexOf('rel="stylesheet"'));
    },
    BUILD_TIMEOUT,
  );

  it(
    'reads the language from the address where the address says it, under the base',
    async () => {
      const { page } = await app({
        config: { routing: 'prefix-except-source', render: { base: '/shop/' } },
        vite: { base: '/shop/' },
      });
      expect(asks(page, { path: '/shop/es/cart' })).toEqual([
        expect.stringMatching(/^\/shop\/assets\/es-/),
      ]);
      expect(asks(page, { path: '/shop/cart', choice: 'es' })).toEqual([]);
    },
    BUILD_TIMEOUT,
  );

  it(
    'names the files next to the page where the base is relative',
    async () => {
      const { page } = await app({
        vite: {
          base: './',
          build: { rolldownOptions: { input: 'nested/index.html' } },
        },
        html: { 'nested/index.html': HTML },
      });
      expect(asks(page, { choice: 'es' })).toEqual([expect.stringMatching(/^\.\.\/assets\/es-/)]);
    },
    BUILD_TIMEOUT,
  );

  it(
    'takes the nonce of the project, as every script Vite writes',
    async () => {
      const { page } = await app({ vite: { html: { cspNonce: 'N0NCE' } } });
      expect(page).toMatch(/<script data-language-files="[^"]*" nonce="N0NCE">/);
    },
    BUILD_TIMEOUT,
  );

  it(
    'leaves alone a page of the same site that never loads verbaly/app',
    async () => {
      const plain = HTML.replace('/src/main.js', '/src/plain.js');
      const { page, read } = await app({
        html: {
          'index.html': HTML,
          'plain.html': plain,
          'src/plain.js': 'document.title = "x";\n',
        },
        vite: { build: { rolldownOptions: { input: ['index.html', 'plain.html'] } } },
      });
      expect(page).toContain('data-language-files');
      expect(read('plain.html')).not.toContain('data-language-files');
    },
    BUILD_TIMEOUT,
  );

  it(
    'is the script whose hash the README tells a security policy to allow',
    async () => {
      const [, , code] = SCRIPT.exec((await app()).page)!;
      const hash = createHash('sha256').update(code!).digest('base64');
      const readme = readFileSync(join(import.meta.dirname, '..', 'README.md'), 'utf8');
      expect(readme).toContain(`'sha256-${hash}'`);
    },
    BUILD_TIMEOUT,
  );

  it.each<[string, Options]>([
    ['its pages bring their texts', { config: { render: { inlineCatalog: true } } }],
    ['it turned modulepreload off', { vite: { build: { modulePreload: false } } }],
    ['it rewrites its own urls', { vite: { experimental: { renderBuiltUrl: () => undefined } } }],
    [
      'a relative base meets a language in the address',
      { config: { routing: 'prefix-all' }, vite: { base: './' } },
    ],
    ['there is one language', { config: { locales: ['en'] } }],
  ])(
    'leaves the page as it was where %s',
    async (_, options) => {
      expect((await app(options)).page).not.toContain('data-language-files');
    },
    BUILD_TIMEOUT,
  );

  // two builds that never meet: SvelteKit and Nuxt make one for the server and one for the browser
  const onServer = (host: string) =>
    app({
      pkg: { dependencies: { [host]: '*' } },
      vite: {
        build: { ssr: 'src/main.js', rolldownOptions: { output: { entryFileNames: 'main.js' } } },
        ssr: { noExternal: true },
      },
      html: {},
    }).then(({ read }) => read('main.js'));

  it.each(['@sveltejs/kit', 'nuxt'])(
    'says on the server of %s the name the browser build gave each file',
    async (host) => {
      const names = { chunkFileNames: 'in/chunks/[hash].js' };
      const client = await app({
        pkg: { dependencies: { [host]: '*' } },
        vite: { build: { rolldownOptions: { output: names } } },
      });
      const [, map] = /Symbol\.for\(["']verbaly\.files["']\)\] = (\{.*?\});/s.exec(
        await onServer(host),
      )!;
      const said = runInNewContext(`(${map})`) as Record<string, string[]>;
      expect(Object.keys(said)).toEqual(['es', 'pt', 'pt-BR']);
      expect([...said['pt-BR']!]).toEqual([expect.stringMatching(/^pt-BR-/), said.pt![0]]);
      expect(client.files).toContain(`in/chunks/${said.es![0]}`);
      expect(client.read(`in/chunks/${said.es![0]}`)).toContain('Bienvenida');
    },
    BUILD_TIMEOUT,
  );

  // the files are a build's: nuxt dev loads the same module, and its page asked for one of them
  it.each(['@sveltejs/kit', 'nuxt'])('leaves no names on the dev server of %s', async (host) => {
    const { root } = await app({ pkg: { dependencies: { [host]: '*' } } });
    const server = await createServer({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [verbalyPlugin()],
      resolve: { alias: [{ find: /^verbaly$/, replacement: core }] },
      server: { middlewareMode: true, ws: false, watch: null },
      optimizeDeps: { noDiscovery: true },
    });
    try {
      const { code } = (await server.environments.ssr.transformRequest('virtual:verbaly'))!;
      expect(code).toContain('sharedCatalog');
      expect(code).not.toContain('verbaly.files');
    } finally {
      await server.close();
    }
  });

  it(
    'leaves no names on a server that writes no page of ours',
    async () => {
      expect(await onServer('fastify')).not.toContain('verbaly.files');
    },
    BUILD_TIMEOUT,
  );
});
