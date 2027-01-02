import fs, { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { init } from '../src/project/init';

const DEPS: Record<string, Record<string, string>> = {
  vite: { vite: '^8.0.0', react: '^19.0.0' },
  next: { next: '^16.0.0', react: '^19.0.0' },
  nuxt: { nuxt: '^4.0.0' },
  astro: { astro: '^7.0.0' },
  sveltekit: { '@sveltejs/kit': '^3.0.0', svelte: '^5.0.0', vite: '^8.0.0' },
  webpack: { webpack: '^5.0.0' },
};

function project(host: string, files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'verbaly-wire-'));
  const all = {
    'package.json': JSON.stringify({ type: 'module', dependencies: DEPS[host] }),
    ...files,
  };
  for (const [path, code] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), code);
  }
  return root;
}

// a file the system will not let anyone write, whoever runs the tests
function refuseWrites(end: string): void {
  const write = fs.writeFileSync;
  const refused = vi.spyOn(fs, 'writeFileSync').mockImplementation((path, ...rest) => {
    if (String(path).endsWith(end)) throw new Error('EACCES');
    return (write as (...args: unknown[]) => void)(path, ...rest);
  });
  syncBuiltinESMExports();
  onTestFinished(() => {
    refused.mockRestore();
    syncBuiltinESMExports();
  });
}

const read = (root: string, path: string) => readFileSync(join(root, path), 'utf8');

async function wired(host: string, path: string, code: string): Promise<string | undefined> {
  const root = project(host, { [path]: code });
  const { connected } = await init({ root });
  const after = read(root, path);
  // whatever it did, it says so, and a second run finds nothing left to do
  expect(connected.includes(path)).toBe(after !== code);
  expect((await init({ root })).connected).toEqual([]);
  expect(read(root, path)).toBe(after);
  return after === code ? undefined : after;
}

describe('init connects a Vite project', () => {
  it('writes in the hand of the file: its quotes, its semicolons, its lines', async () => {
    const starter =
      "import react from '@vitejs/plugin-react'\nimport { defineConfig } from 'vite'\n\n" +
      'export default defineConfig({\n  plugins: [react()],\n})\n';
    expect(await wired('vite', 'vite.config.ts', starter)).toBe(
      "import react from '@vitejs/plugin-react'\nimport { defineConfig } from 'vite'\n" +
        "import verbaly from '@verbaly/vite'\n\n" +
        'export default defineConfig({\n  plugins: [verbaly(), react()],\n})\n',
    );
    const lines =
      'import { defineConfig } from "vite";\nexport default defineConfig({\n  plugins: [\n    react(),\n    x(),\n  ],\n});\n';
    const after = await wired('vite', 'vite.config.js', lines);
    expect(after).toContain('import verbaly from "@verbaly/vite";');
    expect(after).toContain('plugins: [\n    verbaly(),\n    react(),\n    x(),\n  ],');
  });

  it('finds the config behind a function, a const, a type and an empty object', async () => {
    const has = 'plugins: [verbaly()';
    const head = "import { defineConfig } from 'vite';\n";
    const shapes = [
      'export default defineConfig(({ mode }) => ({ plugins: [react()] }));',
      'export default defineConfig(({ mode }) => {\n  const env = 1;\n  return { plugins: [] };\n});',
      'const config = { base: "/app" };\nexport default config;',
      'export default { plugins: [react()] } satisfies UserConfig;',
      'export default defineConfig({});',
      'export default defineConfig({ ...base, plugins: [react()] });',
    ];
    for (const shape of shapes) {
      expect(await wired('vite', 'vite.config.ts', head + shape), shape).toContain(has);
    }
  });

  it('leaves alone what it would have to guess, and names the line', async () => {
    const shapes = [
      'export default defineConfig(({ mode }) => {\n  if (mode === "x") return { plugins: [] };\n  return {};\n});',
      'export default defineConfig({ plugins });',
      'export default defineConfig({ ...base });',
      'export default defineConfig({ plugins: [react()], ...base });',
      'export default mergeConfig(base, { plugins: [] });',
      'const verbaly = 1;\nexport default { plugins: [] };',
      "const react = require('react');\nmodule.exports = { plugins: [] };",
      'export default defineConfig({ plugins: [react( });',
    ];
    for (const shape of shapes) {
      expect(await wired('vite', 'vite.config.ts', shape), shape).toBeUndefined();
    }
    const root = project('vite', { 'vite.config.ts': 'export default defineConfig({ plugins });' });
    expect((await init({ root })).next).toContain('add verbaly() to the plugins in vite.config');
  });

  it('keeps every comment where it was, once', async () => {
    const listed =
      'export default {\n  plugins: [\n    // @ts-expect-error old types\n    legacy(),\n  ],\n};\n';
    const after = await wired('vite', 'vite.config.ts', listed);
    expect(after).toContain(
      '[\n    verbaly(),\n    // @ts-expect-error old types\n    legacy(),\n  ]',
    );
    const only = "export default defineConfig({\n  // site: 'https://example.com',\n});\n";
    const astro = await wired('astro', 'astro.config.mjs', only);
    expect(astro).toContain("// site: 'https://example.com',");
    expect(astro).toContain('integrations: [verbaly()]');
    const first = 'export default {\n  // the port\n  server: { port: 1 },\n};\n';
    expect((await wired('vite', 'vite.config.ts', first))!.match(/the port/g)).toHaveLength(1);
  });

  it('stays on the line of a first plugin that takes several', async () => {
    const code = 'export default {\n  plugins: [react({\n    fast: true,\n  }), x()],\n};\n';
    expect(await wired('vite', 'vite.config.ts', code)).toContain('plugins: [verbaly(), react({\n');
  });

  it('puts the plugin in the list, and not inside the parentheses of the first one', async () => {
    const code = 'export default { plugins: [(isDev && inspect()), react()] };';
    expect(await wired('vite', 'vite.config.ts', code)).toContain(
      'plugins: [verbaly(), (isDev && inspect()), react()]',
    );
  });

  it('waits where the config is changed after it is written', async () => {
    const code =
      'const config = { plugins: [] };\nconfig.plugins = plugins;\nexport default config;\n';
    expect(await wired('vite', 'vite.config.ts', code)).toBeUndefined();
  });

  it('takes a name in a comment, or an import nobody uses, for what it is', async () => {
    const said = "// import verbaly from '@verbaly/vite'\nexport default { plugins: [] };\n";
    expect(await wired('vite', 'vite.config.ts', said)).toContain('plugins: [verbaly()]');
    const code = "import verbaly from '@verbaly/vite';\nexport default { plugins: [] };\n";
    const root = project('vite', { 'vite.config.ts': code });
    const { connected, next } = await init({ root });
    expect(connected).toEqual([]);
    expect(next).toContain('add verbaly() to the plugins in vite.config');
  });

  it('leaves a config Vite would load as CommonJS, where our plugin does not load', async () => {
    const common = JSON.stringify({ dependencies: DEPS.vite });
    const code = 'export default { plugins: [] };';
    const root = project('vite', { 'package.json': common, 'vite.config.ts': code });
    const { connected, next } = await init({ root });
    expect(connected).toEqual([]);
    expect(read(root, 'vite.config.ts')).toBe(code);
    expect(next.join('\n')).toContain('rename vite.config.ts to vite.config.mts');
    // its own extension says it is a module, whatever the package is
    const named = project('vite', { 'package.json': common, 'vite.config.mts': code });
    expect((await init({ root: named })).connected).toEqual(['vite.config.mts']);
    const runs = JSON.stringify({ scripts: { dev: 'vite' }, dependencies: DEPS.vite });
    const none = project('vite', { 'package.json': runs, 'tsconfig.json': '{}' });
    expect((await init({ root: none })).created).toContain('vite.config.mts');
  });

  it('finds the list whatever way its name is written', async () => {
    const quoted = await wired(
      'vite',
      'vite.config.ts',
      "export default { 'plugins': [react()] };",
    );
    expect(quoted).toContain("{ 'plugins': [verbaly(), react()] }");
    const computed = "export default { ['plu' + 'gins']: [react()] };";
    expect(await wired('vite', 'vite.config.ts', computed)).toBeUndefined();
  });

  it('writes the config a project runs without', async () => {
    const scripts = (dev: string) =>
      JSON.stringify({ type: 'module', scripts: { dev }, dependencies: DEPS.vite });
    const root = project('vite', { 'tsconfig.json': '{}', 'package.json': scripts('vite') });
    const { created } = await init({ root });
    expect(created).toContain('vite.config.ts');
    expect(read(root, 'vite.config.ts')).toContain('plugins: [verbaly()]');
    // another tool on top of Vite reads a config of its own, and never this one
    for (const dev of ['electron-vite dev', 'vite --config tools/vite.ts', 'vitest']) {
      const other = project('vite', { 'package.json': scripts(dev) });
      const result = await init({ root: other });
      expect(result.created.join(), dev).not.toContain('vite.config');
      expect(result.next, dev).toContain('add verbaly() to the plugins in vite.config');
    }
  });
});

describe('init connects the frameworks', () => {
  it('adds the module to Nuxt and the integration to Astro', async () => {
    const nuxt = "export default defineNuxtConfig({\n  compatibilityDate: '2026-01-01',\n})\n";
    expect(await wired('nuxt', 'nuxt.config.ts', nuxt)).toBe(
      "export default defineNuxtConfig({\n  modules: ['@verbaly/nuxt'],\n  compatibilityDate: '2026-01-01',\n})\n",
    );
    const astro =
      "// @ts-check\nimport { defineConfig } from 'astro/config';\n\nexport default defineConfig({});\n";
    const after = await wired('astro', 'astro.config.mjs', astro);
    expect(after).toContain("import verbaly from '@verbaly/astro';");
    expect(after).toContain('defineConfig({ integrations: [verbaly()] })');
  });

  it('wraps whatever Next exports, as a module or as CommonJS', async () => {
    const wrap = async (code: string) => wired('next', 'next.config.ts', code);
    expect(await wrap('const nextConfig = {};\n\nexport default nextConfig;\n')).toContain(
      'export default withVerbaly(nextConfig);',
    );
    expect(await wrap('export default withMDX({ reactStrictMode: true });')).toContain(
      'export default withVerbaly(withMDX({ reactStrictMode: true }));',
    );
    expect(await wrap('module.exports = { poweredByHeader: false };')).toBe(
      "const { withVerbaly } = require('@verbaly/next');\nmodule.exports = withVerbaly({ poweredByHeader: false });",
    );
    expect(await wrap('export default async function config() { return {}; }')).toBeUndefined();
  });

  it('keeps the plugin of webpack as a step, since its config has any shape', async () => {
    const root = project('webpack', { 'webpack.config.js': 'module.exports = {};' });
    const { connected, next } = await init({ root });
    expect(connected).toEqual([]);
    expect(next.join('\n')).toContain('add the verbaly webpack plugin');
  });
});

describe('init connects the layout of a Next app', () => {
  const LAYOUT =
    'import "./globals.css";\n\nexport default function RootLayout({ children }: LayoutProps<"/">) {\n' +
    '  return (\n    <html\n      lang="en"\n      className="h-full"\n    >\n' +
    '      <body className="flex">{children}</body>\n    </html>\n  );\n}\n';
  const installed = (version: string) => ({
    'node_modules/next/package.json': JSON.stringify({ version }),
  });
  const layout = async (code: string, config = 'export default {};', extra = {}) => {
    const files = { 'app/layout.tsx': code, 'next.config.ts': config, ...installed('16.5.3') };
    const root = project('next', { ...files, ...extra });
    const result = await init({ root });
    return { after: read(root, 'app/layout.tsx'), ...result };
  };

  it('hands the language and the catalog to every page under it', async () => {
    const { after, connected } = await layout(LAYOUT);
    expect(connected).toEqual(['next.config.ts', 'app/layout.tsx']);
    expect(after).toContain(
      'import "./globals.css";\nimport { getRequestLocale, getVerbalyProps } from "@verbaly/next/server";',
    );
    expect(after).toContain('export default async function RootLayout');
    expect(after).toContain('  const props = await getVerbalyProps();\n  return (');
    expect(after).toContain(
      'lang={locale} dir={localeDirection(locale)}\n      className="h-full"',
    );
    expect(after).toContain(
      '<body className="flex"><VerbalyProvider {...props}>{children}</VerbalyProvider></body>',
    );
    // the line is for cacheComponents only: without it, it asks for nothing
    expect(after).not.toContain('instant');
    expect((await layout(LAYOUT, 'export default { cacheComponents: true };')).after).toContain(
      'export const instant = false;',
    );
  });

  it('reaches the header and the footer beside the page, which may translate too', async () => {
    const { after } = await layout(LAYOUT.replace('{children}', '<Header />{children}<Footer />'));
    expect(after).toContain(
      '<VerbalyProvider {...props}><Header />{children}<Footer /></VerbalyProvider></body>',
    );
  });

  it('writes a new config under a name Next reads on every Node', async () => {
    const common = JSON.stringify({ dependencies: DEPS.next });
    const files = { 'package.json': common, 'app/layout.tsx': LAYOUT };
    const typed = project('next', { ...files, 'tsconfig.json': '{}' });
    expect((await init({ root: typed })).created).toContain('next.config.ts');
    const plain = project('next', files);
    expect((await init({ root: plain })).created).toContain('next.config.mjs');
  });

  it('asks for nothing where the layout of the language already has the provider', async () => {
    const own = "import { VerbalyProvider } from '@verbaly/next/client';\n";
    const wrapped =
      "import { withVerbaly } from '@verbaly/next';\nexport default withVerbaly({});\n";
    const root = project('next', { 'next.config.ts': wrapped, 'app/[locale]/layout.tsx': own });
    expect((await init({ root })).next.join('\n')).not.toContain('VerbalyProvider');
    const pages = project('next', { 'next.config.ts': wrapped, 'pages/index.tsx': '' });
    expect((await init({ root: pages })).next.join('\n')).toContain('App Router');
  });

  it('edits a layout written on one line, with none of it said twice', async () => {
    const { after } = await layout(
      'export default function RootLayout({ children }) { return <html><body>{children}</body></html>; }',
    );
    expect(after.match(/function RootLayout/g)).toHaveLength(1);
    expect(after).toContain('return <html lang={locale} dir={localeDirection(locale)}>');
  });

  it('touches no layout while the config that provides its imports is not connected', async () => {
    const config = 'export default async function config() { return {}; }';
    const { after, connected, next } = await layout(LAYOUT, config);
    expect(connected).toEqual([]);
    expect(after).toBe(LAYOUT);
    expect(next.join('\n')).toContain('init again');
  });

  // the layouts of apps people wrote, which no starter looks like
  const PROVIDED = '<VerbalyProvider {...props}>{children}</VerbalyProvider>';
  const HTML = '<html lang="en"><body>{children}</body></html>';
  const SPOKEN = `<html lang={locale} dir={localeDirection(locale)}><body>${PROVIDED}</body></html>`;
  const rootOf = (jsx: string, before = ''): string =>
    `${before}export default function RootLayout({ children }) {\n  return ${jsx};\n}\n`;

  it.each([
    ['the locale of its metadata', "export const metadata = { openGraph: { locale: 'en_US' } };\n"],
    ['a prop called like ours', 'export const Aside = () => <Map locale="en" props={{}} />;\n'],
    ['the option that asks for the request', "export const dynamic = 'force-dynamic';\n"],
    ['something that loads late', "import dynamic from 'next/dynamic';\n"],
  ])('is not stopped by %s', async (_, before) => {
    const { after, connected } = await layout(rootOf(HTML, before));
    expect(connected).toContain('app/layout.tsx');
    expect(after).toContain(SPOKEN);
  });

  it.each([
    [
      'a provider',
      `<ClerkProvider>${HTML}</ClerkProvider>`,
      `<ClerkProvider>${SPOKEN}</ClerkProvider>`,
    ],
    ['a fragment', `<>${HTML}</>`, `<>${SPOKEN}</>`],
  ])('finds the page inside %s', async (_, jsx, out) => {
    expect((await layout(rootOf(jsx))).after).toContain(`return ${out};`);
  });

  it('follows the name of a layout kept in a constant, or declared before', async () => {
    const arrow = `const RootLayout = async ({ children }) => {\n  return ${HTML};\n};\n\nexport default RootLayout;\n`;
    const { after } = await layout(arrow);
    expect(after).toContain('const RootLayout = async ({ children }) => {\n  const locale = await');
    expect(after).toContain(SPOKEN);
    const waits = arrow.replace('async ', '');
    expect((await layout(waits)).after).toContain('const RootLayout = async ({ children }) => {');
    const named = rootOf(HTML).replace('export default ', '') + 'export default RootLayout;\n';
    expect((await layout(named)).after).toContain('async function RootLayout');
  });

  it('keeps the type it returns true, now that it waits', async () => {
    const typed = rootOf(HTML).replace(') {', '): React.ReactNode {');
    expect((await layout(typed)).after).toContain('): Promise<React.ReactNode> {');
    const waits = typed
      .replace('function', 'async function')
      .replace('React.ReactNode', 'Promise<X>');
    expect((await layout(waits)).after).toContain('): Promise<X> {');
  });

  it('takes another name where the layout calls its own props', async () => {
    const own = rootOf(HTML)
      .replace('{ children }', 'props')
      .replace('{children}', '{props.children}');
    const { after } = await layout(own);
    expect(after).toContain('const verbaly = await getVerbalyProps();');
    expect(after).toContain('<VerbalyProvider {...verbaly}>{props.children}</VerbalyProvider>');
  });

  it('leaves it to a person where the folder has another name and its page says a language', async () => {
    const page = 'export default ({ params }) => <Home lang={params.culture} />;\n';
    const { after } = await layout(LAYOUT, undefined, { 'app/[zone]/page.tsx': page });
    expect(after).toBe(LAYOUT);
  });

  it('reads the request under a folder that is no language', async () => {
    for (const folder of ['[page]', '[...slug]', '[username]']) {
      const { connected } = await layout(LAYOUT, undefined, { [`app/${folder}/page.tsx`]: '' });
      expect(connected, folder).toContain('app/layout.tsx');
    }
  });

  it('leaves it to a person where the language is not the request to give', async () => {
    const same = async (code: string, config?: string, extra?: object) => {
      const { after, next } = await layout(code, config, extra);
      expect(after).toBe(code);
      expect(next.join('\n')).toContain('add VerbalyProvider to app/layout.tsx');
    };
    await same(LAYOUT, "export default { output: 'export' };");
    await same(LAYOUT, "export default { output: process.env.STATIC ? 'export' : undefined };");
    await same(LAYOUT, "const output = 'export';\nexport default { output };");
    await same(`// the root\n'use client';\n${LAYOUT}`);
    // a cached layout may not read the request
    await same(`'use cache';\n${LAYOUT}`);
    await same(LAYOUT.replace('{\n  return', "{\n  'use cache';\n  return"));
    // the line that allows it there exists since 16.3
    await same(LAYOUT, 'export default { cacheComponents: true };', installed('16.2.12'));
    for (const line of ["export const dynamic = 'error';", 'export const instant = true;']) {
      await same(LAYOUT.replace('export default', `${line}\n\nexport default`));
    }
    await same(LAYOUT, "export default { cacheComponents: process.env.CACHE !== '0' };");
    // it reads a text of ours, and has no provider
    const title = "import { getT } from '@verbaly/next/server';\nexport const title = getT;\n";
    const { after, connected } = await layout(title + LAYOUT);
    expect(connected).toContain('app/layout.tsx');
    expect(after).toContain('<VerbalyProvider {...props}>');
    for (const folder of ['[locale]', '[lang]', '[[lng]]', '[country]', '[l]', '[culture]']) {
      await same(LAYOUT, undefined, { [`app/${folder}/page.tsx`]: '' });
    }
    await same(rootOf(HTML).replace('  return', '  useTheme();\n  return'));
    await same(rootOf(`on ? ${HTML} : ${HTML}`));
    await same(
      `const RootLayout: FC = ({ children }) => {\n  return ${HTML};\n};\nexport default RootLayout;\n`,
    );
    await same(
      `let RootLayout = ({ children }) => {\n  return ${HTML};\n};\nexport default RootLayout;\n`,
    );
    await same(
      rootOf(HTML).replace('export default ', '') + 'export default withTheme(RootLayout);\n',
    );
    await same(LAYOUT.replace('lang="en"', 'lang={lang}'));
    await same(LAYOUT.replace(/<body[^]*<\/body>/, '<Shell>{children}</Shell>'));
    await same(`'use client';\n${LAYOUT}`);
    await same(
      LAYOUT.replace(
        'export default function RootLayout',
        'const locale = 1;\nexport default function RootLayout',
      ),
    );
  });
});

describe('init connects a SvelteKit app', () => {
  const FILES = {
    'tsconfig.json': '{}',
    'vite.config.ts':
      "import { sveltekit } from '@sveltejs/kit/vite';\n\nexport default { plugins: [sveltekit()] };\n",
    'src/app.html': '<!doctype html>\n<html lang="en">\n\t<head></head>\n</html>\n',
    'src/app.d.ts':
      'declare global {\n\tnamespace App {\n\t\t// interface Error {}\n\t\t// interface Locals {}\n\t}\n}\n\nexport {};\n',
    'src/routes/+layout.svelte':
      '<script lang="ts">\n\timport favicon from \'$lib/favicon.svg\';\n\n\tlet { children } = $props();\n</script>\n\n{@render children()}\n',
  };

  it('asks for nothing the second time in a SvelteKit app it connected', async () => {
    const root = project('sveltekit', FILES);
    await init({ root });
    const before = read(root, 'src/app.d.ts');
    const { connected, created, next } = await init({ root });
    expect([...connected, ...created]).toEqual([]);
    expect(next.join('\n')).not.toContain('waits for you');
    expect(read(root, 'src/app.d.ts')).toBe(before);
  });

  it('answers each request in its language, from the hook to the layout', async () => {
    const root = project('sveltekit', FILES);
    const { created, connected } = await init({ root });
    expect(created).toEqual(
      expect.arrayContaining([
        'src/hooks.server.ts',
        'src/routes/+layout.server.ts',
        'src/routes/+layout.ts',
      ]),
    );
    expect(connected).toEqual([
      'vite.config.ts',
      'src/app.html',
      'src/app.d.ts',
      'src/routes/+layout.svelte',
    ]);
    expect(read(root, 'src/app.html')).toContain(
      '<html lang="%verbaly.lang%" dir="%verbaly.dir%">',
    );
    expect(read(root, 'src/app.d.ts')).toContain(
      '\t\tinterface Locals {\n\t\t\tverbalyLocale: string;\n\t\t}',
    );
    const layout = read(root, 'src/routes/+layout.svelte');
    expect(layout).toContain("\timport { provideVerbaly } from '@verbaly/svelte';\n");
    expect(layout).toContain('\tlet { data, children } = $props();\n');
    expect((await init({ root })).connected).toEqual([]);
  });

  it('reads the layout with the type its starter writes, and leaves one spelled out', async () => {
    const path = 'src/routes/+layout.svelte';
    const layout = (props: string) => ({
      ...FILES,
      [path]: `<script lang="ts">\n\t${props}\n</script>\n`,
    });
    const typed = project('sveltekit', layout('let { children }: LayoutProps = $props();'));
    await init({ root: typed });
    expect(read(typed, path)).toContain('\tlet { data, children }: LayoutProps = $props();\n');
    const own = 'let { children }: { children: Snippet } = $props();';
    const spelled = project('sveltekit', layout(own));
    const { next } = await init({ root: spelled });
    expect(read(spelled, path)).toContain(own);
    expect(next.join('\n')).toContain(`${path} is yours`);
  });

  // each piece reads what the one before it gives: half of them answer 500 on every page
  it('writes none of the pieces when one of them is the author’s, and says which', async () => {
    const hook = 'export const handle = ({ event, resolve }) => resolve(event);\n';
    const theirs = {
      'src/hooks.server.ts': hook,
      'src/hooks.server/index.ts': hook,
      'src/routes/+layout.server.ts': 'export const load = () => ({ user: 1 });\n',
      'src/routes/+layout.ts': 'export const ssr = false;\n',
    };
    for (const [path, code] of Object.entries(theirs)) {
      const root = project('sveltekit', { ...FILES, [path]: code });
      const { created, connected, next } = await init({ root });
      expect(connected, path).toEqual(['vite.config.ts']);
      expect(
        created.filter((file) => file.startsWith('src/')),
        path,
      ).toEqual([]);
      expect(read(root, 'src/app.html'), path).toBe(FILES['src/app.html']);
      expect(next.join('\n'), path).toContain(`${path} is yours`);
    }
  });

  it('takes a piece left in a comment for what it is, on one line or on several', async () => {
    const html =
      '<!--\n  <html lang="%verbaly.lang%" dir="%verbaly.dir%">\n-->\n<html lang="en">\n</html>\n';
    const root = project('sveltekit', { ...FILES, 'src/app.html': html });
    expect((await init({ root })).connected).toContain('src/app.html');
    expect(read(root, 'src/app.html')).toContain('-->\n<html lang="%verbaly.lang%"');
    const old = '<!-- <html lang="en"> -->\n<html lang="es">\n</html>\n';
    const kept = project('sveltekit', { ...FILES, 'src/app.html': old });
    await init({ root: kept });
    expect(read(kept, 'src/app.html')).toBe(
      '<!-- <html lang="en"> -->\n<html lang="%verbaly.lang%" dir="%verbaly.dir%">\n</html>\n',
    );
    for (const hook of [
      '/*\nexport const handle = verbalyHandle({ locales });\n*/\nexport const handle = mine;\n',
      '// export const handle = verbalyHandle({ locales });\nexport const handle = mine;\n',
    ]) {
      const theirs = project('sveltekit', { ...FILES, 'src/hooks.server.ts': hook });
      const { created, next } = await init({ root: theirs });
      expect(created.filter((file) => file.startsWith('src/'))).toEqual([]);
      expect(next.join('\n')).toContain('src/hooks.server.ts is yours');
    }
  });

  it('puts everything back when one of them cannot be written', async () => {
    const root = project('sveltekit', FILES);
    refuseWrites('+layout.ts');
    const { created, connected, next } = await init({ root });
    expect([connected, created.filter((file) => file.startsWith('src/'))]).toEqual([
      ['vite.config.ts'],
      [],
    ]);
    expect(existsSync(join(root, 'src/hooks.server.ts'))).toBe(false);
    expect(read(root, 'src/app.html')).toBe(FILES['src/app.html']);
    expect(next.join('\n')).toContain('src/routes/+layout.ts could not be written');
  });

  it('writes none of them either while vite.config is not connected', async () => {
    const root = project('sveltekit', {
      ...FILES,
      'vite.config.ts': 'export default { plugins };',
    });
    const { created, connected } = await init({ root });
    expect([connected, created.filter((file) => file.startsWith('src/'))]).toEqual([[], []]);
  });
});

describe('init leaves the files of a project as it found them', () => {
  it('keeps the line endings of a file saved on Windows', async () => {
    const vite =
      "import { defineConfig } from 'vite';\r\n\r\nexport default defineConfig({\r\n  plugins: [],\r\n});\r\n";
    const after = await wired('vite', 'vite.config.ts', vite);
    expect(after).toContain("\r\nimport verbaly from '@verbaly/vite';\r\n");
    expect(after!.replace(/\r\n/g, '')).not.toContain('\n');
  });

  it('goes on past one it cannot write, and names what is left', async () => {
    const root = project('vite', { 'vite.config.ts': 'export default { plugins: [] };' });
    refuseWrites('vite.config.ts');
    const { connected, next } = await init({ root });
    expect(connected).toEqual([]);
    expect(next).toContain('add verbaly() to the plugins in vite.config');
  });
});

describe('init installs what the project lacks', () => {
  const VITE = "import { defineConfig } from 'vite';\nexport default defineConfig({});\n";

  it('runs one command per kind of dependency, the verbaly command among them', async () => {
    const root = project('vite', { 'vite.config.ts': VITE, 'pnpm-lock.yaml': '' });
    const ran: string[] = [];
    const { installed, next } = await init({ root, install: async (c) => ran.push(c) > 0 });
    // pnpm links a command only for a direct dependency: without the second line there is none
    expect(ran).toEqual([
      'pnpm add verbaly @verbaly/react @verbaly/vite',
      'pnpm add -D @verbaly/compiler',
    ]);
    expect(installed).toEqual(['verbaly', '@verbaly/react', '@verbaly/vite', '@verbaly/compiler']);
    expect(next.join('\n')).not.toContain('pnpm add');
  });

  it('touches no build config when the install fails, which would stop a working project', async () => {
    const root = project('vite', { 'vite.config.ts': VITE });
    const { installed, connected, next } = await init({ root, install: async () => false });
    expect([installed, connected]).toEqual([[], []]);
    expect(read(root, 'vite.config.ts')).toBe(VITE);
    expect(next[0]).toBe('npm install verbaly @verbaly/react @verbaly/vite');
    expect(next[1]).toBe('npm install -D @verbaly/compiler');
    expect(next[2]).toContain('init again');
  });

  it('goes on when pnpm put the packages in and still ended in 1, over a build script', async () => {
    const root = project('vite', { 'vite.config.ts': VITE });
    const install = async (command: string) => {
      const packages = command.split(' ').filter((word) => word.includes('verbaly'));
      const manifest = JSON.parse(read(root, 'package.json'));
      for (const name of packages) {
        manifest.dependencies[name] = '^1.0.0';
        mkdirSync(join(root, 'node_modules', name), { recursive: true });
        writeFileSync(join(root, 'node_modules', name, 'package.json'), '{}');
      }
      writeFileSync(join(root, 'package.json'), JSON.stringify(manifest));
      return false;
    };
    const { installed, connected } = await init({ root, install });
    expect(installed).toContain('@verbaly/compiler');
    expect(connected).toEqual(['vite.config.ts']);
  });

  it('leaves the commands as steps when nobody asked it to run them', async () => {
    const root = project('vite', { 'vite.config.ts': VITE });
    const { connected, next } = await init({ root });
    expect(connected).toEqual(['vite.config.ts']);
    expect(next[0]).toBe('npm install verbaly @verbaly/react @verbaly/vite');
    expect(existsSync(join(root, 'node_modules'))).toBe(false);
  });
});
