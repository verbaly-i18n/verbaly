// the support matrix: each starter on the versions we declare and in the modes we document
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agent } from './agent.mjs';
import { edit, HOSTS, lines } from './hosts.mjs';
import { live, visit } from './read.mjs';

const VITE_PREVIEW = (port) => [
  'node_modules/vite/bin/vite.js',
  'preview',
  '--port',
  String(port),
  '--strictPort',
];
const NEXT_START = (port) => ['node_modules/next/dist/bin/next', 'start', '-p', String(port)];
const NUXT_START = () => ['.output/server/index.mjs'];
const ASTRO_PREVIEW = (port) => [
  'node_modules/astro/bin/astro.mjs',
  'preview',
  '--port',
  String(port),
];
const STATIC = (port) => [
  join(dirname(fileURLToPath(import.meta.url)), 'static.mjs'),
  'dist',
  String(port),
];

// a plural, a currency, a relative time, an ICU message and a link inside a sentence
const FORMATS = {
  en: ['You have 2 messages', 'Total: €1,234.50', 'Updated yesterday', '3 guests'],
  es: ['Tienes 2 mensajes', 'Total: 1234,50 €', 'Actualizado ayer', '3 invitados'],
};
const FEATURES = {
  en: [...FORMATS.en, 'Read the terms before you go on'],
  es: [...FORMATS.es, 'Lee los términos antes de seguir'],
  link: { en: 'terms', es: 'términos' },
};
const CLIENT = {
  en: [...FEATURES.en, 'You have new messages', 'Only 1 seat left', 'Ask Ada for help'],
  es: [...FEATURES.es, 'Tienes mensajes nuevos', 'Solo queda 1 plaza', 'Pide ayuda a Ada'],
  link: FEATURES.link,
};

// texts a person writes in the catalogs, beside the ones the code owns
const CATALOG = {
  guests: [
    '{count, plural, one {# guest} other {# guests}}',
    '{count, plural, one {# invitado} other {# invitados}}',
  ],
  agree: [
    'Read the <terms>terms</terms> before you go on',
    'Lee los <terms>términos</terms> antes de seguir',
  ],
  welcome: ['Welcome back', 'Bienvenido de nuevo'],
  hello: ['Hello {name}', 'Hola {name}'],
  inbox: [
    'You have {count | one: # message | other: # messages}',
    'Tienes {count | one: # mensaje | other: # mensajes}',
  ],
  total: ['Total: {total:currency/EUR}', 'Total: {total:currency/EUR}'],
  updated: ['Updated {days:relative/day}', 'Actualizado {days:relative/day}'],
  'nav.home': ['Home', 'Inicio'],
  'nav.about': ['About', 'Acerca de'],
  'page.home': ['Home page', 'Página de inicio'],
  'page.about': ['About page', 'Página de información'],
  'page.terms': ['Terms page', 'Página de términos'],
  'about.lead': ['Who we are', 'Quiénes somos'],
  'terms.lead': ['The terms', 'Los términos'],
};
const PAGE_KEYS = ['welcome', 'hello', 'inbox', 'total', 'updated', 'guests', 'agree', 'page.home'];
const SITE_KEYS = Object.keys(CATALOG);
const pick = (keys) => Object.fromEntries(keys.map((key) => [key, CATALOG[key]]));

// the entry the adapter READMEs give an app that also reads the browser's language
const ENTRY = {
  'vite-react': {
    'src/main.tsx': lines(
      "import { StrictMode } from 'react';",
      "import { createRoot } from 'react-dom/client';",
      "import { resolveLocale } from 'verbaly';",
      "import { locales, setLocale } from 'verbaly/app';",
      "import App from './App.tsx';",
      '',
      'setLocale(resolveLocale({ supported: locales, path: false })).then(() => {',
      "  createRoot(document.getElementById('root')!).render(",
      '    <StrictMode>',
      '      <App />',
      '    </StrictMode>,',
      '  );',
      '});',
    ),
  },
  'vite-vue': {
    'src/main.ts': lines(
      "import { createApp } from 'vue';",
      "import { resolveLocale } from 'verbaly';",
      "import { locales, setLocale } from 'verbaly/app';",
      "import App from './App.vue';",
      '',
      'const app = createApp(App);',
      "setLocale(resolveLocale({ supported: locales, path: false })).then(() => app.mount('#app'));",
    ),
  },
  'vite-svelte': {
    'src/main.ts': lines(
      "import { mount } from 'svelte';",
      "import { resolveLocale } from 'verbaly';",
      "import { locales, setLocale } from 'verbaly/app';",
      "import App from './App.svelte';",
      '',
      'setLocale(resolveLocale({ supported: locales, path: false })).then(() =>',
      "  mount(App, { target: document.getElementById('app')! }),",
      ');',
    ),
  },
};

// a cell is its host with what it changes; `pages` are folders beside this file, copied over
const cell = (host, change) => ({
  ...HOSTS[host],
  painted: FEATURES,
  catalog: pick(['guests', 'agree']),
  ...change,
  files: { ...HOSTS[host].files, ...ENTRY[host], ...change.files },
});

const react = (change = {}) =>
  cell('vite-react', {
    pages: ['react'],
    catalog: pick(['guests']),
    read: visit(VITE_PREVIEW, { html: false, announces: true }),
    ...change,
  });
const vue = (change = {}) =>
  cell('vite-vue', {
    pages: ['vue'],
    read: visit(VITE_PREVIEW, { html: false, announces: true }),
    ...change,
  });
const svelte = (change = {}) =>
  cell('vite-svelte', {
    pages: ['svelte'],
    read: visit(VITE_PREVIEW, { html: false, announces: true }),
    ...change,
  });
// a link to this page in another language, and the back button, with no load
const languageLinks = (routing) => {
  if (routing === 'no-prefix') return undefined;
  const home = routing === 'prefix-all' ? '/en' : '/';
  return async (page, { settled, extra, said }) => {
    await page.evaluate(() => (globalThis.alive = true));
    await page.click('[data-link="en"]');
    await settled(page, 'after a link to the page in en', 'en', home, extra, said);
    await page.click('[data-link="es"]');
    await settled(page, 'after a link to the page in es', 'es', '/es', extra, said);
    await page.goBack();
    await settled(page, 'after the back button', 'en', home, extra, said);
    if (!(await page.evaluate(() => globalThis.alive)))
      throw new Error('a language link loaded the page');
  };
};
const kit = (routing, change = {}) =>
  cell('sveltekit', {
    pages: routing === 'no-prefix' ? ['sveltekit'] : ['sveltekit', 'sveltekit-prefix'],
    config: routing === 'no-prefix' ? undefined : { routing },
    read: visit(VITE_PREVIEW, { routing, then: languageLinks(routing), announces: true }),
    ...change,
  });
const nuxt = (routing, change = {}) =>
  cell('nuxt', {
    pages: ['nuxt'],
    config: routing === 'no-prefix' ? undefined : { routing },
    read: visit(NUXT_START, { routing, announces: true }),
    ...change,
  });

const nuxtPages = (routing) =>
  nuxt(routing, {
    pages: ['nuxt-pages'],
    read: visit(NUXT_START, { routing, then: languageLinks(routing), announces: true }),
  });

const TURBOPACK = { label: 'turbopack', steps: [['pnpm', 'run', 'build']] };
const WEBPACK = { label: 'webpack', steps: [['pnpm', 'exec', 'next', 'build', '--webpack']] };
// webpack was the default there, and Turbopack a flag
const WEBPACK_15 = { label: 'webpack', steps: [['pnpm', 'exec', 'next', 'build']] };
const TURBOPACK_15 = {
  label: 'turbopack',
  steps: [['pnpm', 'exec', 'next', 'build', '--turbopack']],
};
// one component with no directive, which the page and a Client Component both show
const SHARED = {
  en: [...CLIENT.en, 'Free for everyone', 'New this month'],
  es: [...CLIENT.es, 'Gratis para todos', 'Novedad de este mes'],
  link: CLIENT.link,
};
const next = (change = {}) =>
  cell('next', {
    pages: ['next'],
    painted: SHARED,
    catalog: pick(['guests']),
    read: visit(NEXT_START),
    ...change,
  });
// the language in the address, as step 5 of the README says
const segment = (change = {}) =>
  next({
    pages: ['next', 'next-segment', 'next-root'],
    move: [
      ['app/page.tsx', 'app/[locale]/page.tsx'],
      ['app/counter.tsx', 'app/[locale]/counter.tsx'],
      ['app/notice.tsx', 'app/[locale]/notice.tsx'],
    ],
    drop: ['app/layout.tsx'],
    config: { routing: 'prefix-all' },
    read: visit(NEXT_START, { routing: 'prefix-all', missing: '/foo' }),
    ...change,
  });
// before 16.3 every page of the tree hands its segment over
const handsOver = (dir) =>
  edit(dir, 'app/[locale]/page.tsx', [
    ['getT, Trans', 'getT, setRequestLocale, Trans'],
    ['Page() {', 'Page({ params }: { params: Promise<{ locale: string }> }) {'],
    ['  const t = await', '  setRequestLocale((await params).locale);\n  const t = await'],
  ]);
// the starter turns both on, and the second needs the first
const noCache = (dir) =>
  edit(dir, 'next.config.ts', [
    ['cacheComponents: true', 'cacheComponents: false'],
    ['partialPrefetching: true', 'partialPrefetching: false'],
  ]);
// the README says to leave the line out where there is no cacheComponents
const noInstant = (dir) => edit(dir, 'app/layout.tsx', [['export const instant = false;\n', '']]);

const astro = (change = {}) =>
  cell('astro', {
    pages: ['astro'],
    catalog: pick(['guests']),
    painted: FORMATS,
    read: visit(ASTRO_PREVIEW, { routing: 'prefix-except-source' }),
    ...change,
  });

// from the home page in Spanish to another page and back, through the links the mirror wrote
const walk = async (page, { settled, said }) => {
  const other = { es: ['Quiénes somos'] };
  await page.click('[data-about]');
  await page.waitForURL('**/es/about*');
  const lead = await page.textContent('h1');
  if (lead !== 'Quiénes somos') said.push(`the about page reads "${lead}", not "${other.es[0]}"`);
  const title = await page.title();
  if (title !== 'Página de información') said.push(`the title reads "${title}"`);
  await page.click('[data-home]');
  await settled(page, 'back on the home page', 'es', '/es', FEATURES, said);
};
const mirror = (render = {}, change = {}) =>
  cell('astro', {
    // the mirror writes the languages, so Astro's own routing stays out
    wire: undefined,
    pages: ['mirror'],
    drop: ['src/components/Greeting.astro', 'src/pages/es/index.astro'],
    catalog: pick(SITE_KEYS),
    config: { render: { baseUrl: 'https://example.com', sitemap: true, ...render } },
    read: visit(ASTRO_PREVIEW, { routing: 'prefix-except-source', then: walk }),
    ...change,
  });
const dom = (render = {}, change = {}) => ({
  create: ['create-vite@latest', 'app', '--template', 'vanilla-ts', '--no-interactive'],
  createFlags: ['--no-immediate'],
  add: ['verbaly', '@verbaly/vite'],
  show: ['vite'],
  files: {},
  pages: ['dom'],
  catalog: pick(PAGE_KEYS),
  config: { render },
  painted: FEATURES,
  builds: [
    {
      steps: [
        ['pnpm', 'run', 'build'],
        ['pnpm', 'exec', 'verbaly', 'render'],
      ],
    },
  ],
  read: visit(STATIC, { routing: 'prefix-except-source' }),
  ...change,
});

// no starter to run for these: the config their own guide starts from, and our README's line
const bundler = (name, { dev, config, build }) => ({
  scaffold: (dir) => {
    mkdirSync(join(dir, 'dist'), { recursive: true });
    writeFileSync(
      join(dir, 'package.json'),
      `${JSON.stringify({ name: 'app', private: true, type: 'module' }, null, 2)}\n`,
    );
    writeFileSync(
      join(dir, 'dist', 'index.html'),
      '<html lang="en"><body><div id="root"></div><script type="module" src="/main.js"></script></body></html>\n',
    );
  },
  deps: ['react', 'react-dom'],
  devDeps: dev,
  add: ['verbaly', '@verbaly/react', '@verbaly/unplugin'],
  show: [name, 'react'],
  files: { ...ENTRY['vite-react'], ...config },
  pages: ['react'],
  catalog: pick(['guests']),
  painted: FEATURES,
  builds: [{ steps: [build] }],
  read: visit(STATIC, { html: false }),
});
const SWC_RULE = (loader) =>
  lines(
    '  module: {',
    '    rules: [',
    '      {',
    '        test: /\\.tsx?$/,',
    `        loader: '${loader}',`,
    '        options: {',
    '          jsc: {',
    "            parser: { syntax: 'typescript', tsx: true },",
    "            transform: { react: { runtime: 'automatic' } },",
    '          },',
    '        },',
    '      },',
    '    ],',
    '  },',
  );
const packConfig = (flavor, loader) =>
  lines(
    "import { verbaly } from '@verbaly/unplugin';",
    '',
    'export default {',
    "  mode: 'production',",
    "  entry: './src/main.tsx',",
    "  output: { path: `${import.meta.dirname}/dist`, filename: 'main.js', publicPath: '/' },",
    "  resolve: { extensions: ['.tsx', '.ts', '.js'] },",
    '  performance: { hints: false },',
    SWC_RULE(loader).trimEnd(),
    `  plugins: [verbaly.${flavor}()],`,
    '};',
  );

const NPM = { pm: 'npm' };
const npmCreate = (host) =>
  HOSTS[host].create.map((arg) => (arg === '--use-pnpm' ? '--use-npm' : arg));
const REACT_18 = {
  react: '18.3.1',
  'react-dom': '18.3.1',
  '@types/react': '^18.3.0',
  '@types/react-dom': '^18.3.0',
};
const create = (host, version) => {
  const [first, ...rest] = HOSTS[host].create;
  return [first.replace(/@latest$/, `@${version}`), ...rest];
};
const NPM_RUN_BUILD = [{ steps: [['npm', 'run', 'build']] }];
const PREACT = {
  create: ['create-vite@latest', 'app', '--template', 'preact-ts', '--no-interactive'],
  show: ['vite', 'preact'],
  // the same name as App.tsx on a disk that ignores case
  clear: ['src/app.tsx'],
  files: {
    'src/main.tsx': lines(
      "import { render } from 'preact';",
      "import { resolveLocale } from 'verbaly';",
      "import { locales, setLocale } from 'verbaly/app';",
      "import App from './App.tsx';",
      '',
      'setLocale(resolveLocale({ supported: locales, path: false })).then(() => {',
      "  render(<App />, document.getElementById('app')!);",
      '});',
    ),
  },
};

// each dev server, with a paragraph added to the page it serves
const VITE_DEV = (port) => [
  'node_modules/vite/bin/vite.js',
  '--port',
  String(port),
  '--strictPort',
];
const dev = (start, file, from, to, options) => ({
  builds: [{ steps: [] }],
  read: live(start, { file, from, to, ...options }),
});
const NEXT_DEV = (port) => ['node_modules/next/dist/bin/next', 'dev', '-p', String(port)];
const NUXT_DEV = (port) => ['node_modules/nuxt/bin/nuxt.mjs', 'dev', '--port', String(port)];
const JSX_LINE = ['<h1>{t`Welcome back`}</h1>', '<h1>{t`Welcome back`}</h1><p>{t`Fresh news`}</p>'];
const VUE_LINE = [
  '<h1>{{ t`Welcome back` }}</h1>',
  '<h1>{{ t`Welcome back` }}</h1><p>{{ t`Fresh news` }}</p>',
];
const SVELTE_LINE = [
  '<h1>{$t`Welcome back`}</h1>',
  '<h1>{$t`Welcome back`}</h1><p>{$t`Fresh news`}</p>',
];

export const CELLS = {
  'vite-react/vite-8': react(),
  'vite-react/react-18': react({ pin: REACT_18 }),
  'vite-react/vite-7': react({ create: create('vite-react', 7) }),
  'vite-react/oldest': react({
    create: create('vite-react', 7),
    pin: { ...REACT_18, react: '18.0.0', 'react-dom': '18.0.0', vite: '7.0.0' },
  }),
  'vite-react/preact-11': react(PREACT),
  'vite-react/preact-10': react({ ...PREACT, pin: { preact: '^10.0.0' } }),
  'vite-react/npm': react({ ...NPM, builds: NPM_RUN_BUILD }),
  'vite-react/dev': react(dev(VITE_DEV, 'src/App.tsx', ...JSX_LINE)),
  'vite-react/dev-vite-7': react({
    create: create('vite-react', 7),
    pin: { vite: '7.0.0' },
    ...dev(VITE_DEV, 'src/App.tsx', ...JSX_LINE),
  }),
  'vite-vue/vite-8': vue(),
  'vite-vue/vite-7': vue({ create: create('vite-vue', 7) }),
  'vite-vue/oldest': vue({
    create: create('vite-vue', 7),
    pin: { vue: '3.4.0', vite: '7.0.0' },
  }),
  'vite-vue/dev': vue(dev(VITE_DEV, 'src/App.vue', ...VUE_LINE)),
  'vite-vue/dev-vite-7': vue({
    create: create('vite-vue', 7),
    pin: { vite: '7.0.0' },
    ...dev(VITE_DEV, 'src/App.vue', ...VUE_LINE),
  }),
  'vite-svelte/vite-8': svelte(),
  'vite-svelte/vite-7': svelte({ create: create('vite-svelte', 7) }),
  'vite-svelte/oldest': svelte({
    create: create('vite-svelte', 7),
    pin: { svelte: '5.0.0', vite: '7.0.0' },
  }),
  'vite-svelte/dev': svelte(dev(VITE_DEV, 'src/App.svelte', ...SVELTE_LINE)),
  'vite-svelte/dev-vite-7': svelte({
    create: create('vite-svelte', 7),
    pin: { vite: '7.0.0' },
    ...dev(VITE_DEV, 'src/App.svelte', ...SVELTE_LINE),
  }),
  'sveltekit/no-prefix': kit('no-prefix'),
  'sveltekit/prefix-except-source': kit('prefix-except-source'),
  'sveltekit/prefix-all': kit('prefix-all'),
  'sveltekit/kit-2': kit('no-prefix', { create: create('sveltekit', '0.17.1') }),
  'sveltekit/kit-2-prefix': kit('prefix-except-source', { create: create('sveltekit', '0.17.1') }),
  'sveltekit/kit-2-prefix-all': kit('prefix-all', { create: create('sveltekit', '0.17.1') }),
  'sveltekit/npm': kit('no-prefix', {
    ...NPM,
    builds: [
      {
        steps: [
          ['npm', 'run', 'check'],
          ['npm', 'run', 'build'],
        ],
      },
    ],
  }),
  'sveltekit/dev': kit('no-prefix', dev(VITE_DEV, 'src/routes/+page.svelte', ...SVELTE_LINE)),
  'next/no-prefix': next({ builds: [TURBOPACK, WEBPACK] }),
  'next/no-cache-components': next({
    wire: noCache,
    after: noInstant,
    builds: [TURBOPACK],
  }),
  'next/prefix-all': segment({ builds: [TURBOPACK, WEBPACK] }),
  // the source language lives in the segment too, so its address needs a rewrite of the app's own
  'next/prefix-except-source': segment({
    pages: ['next', 'next-segment'],
    wire: (dir) => {
      edit(dir, 'next.config.ts', [
        [
          'NextConfig = {',
          "NextConfig = {\n  rewrites: async () => [{ source: '/', destination: '/en' }],",
        ],
      ]);
    },
    config: { routing: 'prefix-except-source' },
    builds: [TURBOPACK],
    read: visit(NEXT_START, { routing: 'prefix-except-source' }),
  }),
  'next/prefix-all-no-cache-components': segment({
    wire: noCache,
    builds: [TURBOPACK],
  }),
  'next/16.2-prefix-all': segment({
    create: create('next', '16.2'),
    after: handsOver,
    builds: [TURBOPACK, WEBPACK],
  }),
  'next/16.0': next({
    create: create('next', '16.0.0'),
    builds: [TURBOPACK, WEBPACK],
  }),
  'next/15.5': next({
    create: create('next', 15),
    createFlags: ['--skip-install'],
    builds: [TURBOPACK_15, WEBPACK_15],
  }),
  'next/15.5-dev': next({
    create: create('next', 15),
    createFlags: ['--skip-install'],
    ...dev((port) => [...NEXT_DEV(port), '--turbopack'], 'app/page.tsx', ...JSX_LINE),
  }),
  'next/15.5-prefix-all': segment({
    create: create('next', 15),
    createFlags: ['--skip-install'],
    after: handsOver,
    builds: [WEBPACK_15],
  }),
  'next/15.0': next({
    create: create('next', '15.0.4'),
    createFlags: ['--skip-install'],
    builds: [WEBPACK_15],
  }),
  'next/npm': next({ ...NPM, create: npmCreate('next'), builds: NPM_RUN_BUILD }),
  'next/dev': next(dev(NEXT_DEV, 'app/page.tsx', ...JSX_LINE)),
  'next/dev-webpack': next(
    dev((port) => [...NEXT_DEV(port), '--webpack'], 'app/page.tsx', ...JSX_LINE),
  ),
  'nuxt/no-prefix': nuxt('no-prefix'),
  'nuxt/prefix-except-source': nuxt('prefix-except-source'),
  'nuxt/prefix-all': nuxt('prefix-all'),
  'nuxt/pages-no-prefix': nuxt('no-prefix', { pages: ['nuxt-pages'] }),
  'nuxt/pages-prefix': nuxtPages('prefix-except-source'),
  'nuxt/pages-prefix-all': nuxtPages('prefix-all'),
  // 4.0.0 cannot serve its own scripts on Windows, with or without Verbaly
  'nuxt/4.1': nuxt('no-prefix', { pin: { nuxt: '4.1.3' } }),
  'nuxt/npm': nuxt('no-prefix', {
    ...NPM,
    create: HOSTS.nuxt.create.map((arg) => (arg === 'pnpm' ? 'npm' : arg)),
    builds: NPM_RUN_BUILD,
  }),
  'nuxt/dev': nuxt('no-prefix', dev(NUXT_DEV, 'app/app.vue', ...VUE_LINE)),
  'nuxt/pages-dev': nuxt('no-prefix', {
    pages: ['nuxt-pages'],
    ...dev(NUXT_DEV, 'app/pages/index.vue', ...VUE_LINE),
  }),
  'astro/paths': astro(),
  'astro/paths-prefix-all': astro({
    pages: ['astro', 'astro-all'],
    drop: ['src/pages/index.astro'],
    wire: (dir) => {
      HOSTS.astro.wire(dir);
      edit(dir, 'astro.config.mjs', [
        ["defaultLocale: 'en'", "defaultLocale: 'en', routing: { prefixDefaultLocale: true }"],
      ]);
    },
    read: visit(ASTRO_PREVIEW, {
      routing: 'prefix-all',
      from: { en: ['/en', '/en', 'en'], es: ['/es', '/es', 'es'] },
    }),
  }),
  'astro/mirror': mirror(),
  'astro/mirror-inline': mirror({ inlineCatalog: true }),
  'astro/7.0': mirror({ inlineCatalog: true }, { pin: { astro: '7.0.0' } }),
  'astro/npm': astro({ ...NPM, builds: NPM_RUN_BUILD }),
  'astro/dev': astro(
    dev(
      (port) => ['node_modules/astro/bin/astro.mjs', 'dev', '--port', String(port)],
      'src/components/Greeting.astro',
      ...JSX_LINE,
      { routing: 'prefix-except-source', stays: false },
    ),
  ),
  'html/render': dom(),
  'html/render-inline': dom({ inlineCatalog: true }),
  'bundler/webpack': bundler('webpack', {
    dev: ['webpack', 'webpack-cli', '@swc/core', 'swc-loader'],
    config: { 'webpack.config.mjs': packConfig('webpack', 'swc-loader') },
    build: ['pnpm', 'exec', 'webpack'],
  }),
  'bundler/rspack': bundler('@rspack/core', {
    dev: ['@rspack/core', '@rspack/cli'],
    config: { 'rspack.config.mjs': packConfig('rspack', 'builtin:swc-loader') },
    build: ['pnpm', 'exec', 'rspack', 'build'],
  }),
  'bundler/rollup': bundler('rollup', {
    dev: [
      'rollup',
      'rollup-plugin-esbuild',
      'esbuild',
      '@rollup/plugin-node-resolve',
      '@rollup/plugin-commonjs',
      '@rollup/plugin-replace',
    ],
    config: {
      'rollup.config.mjs': lines(
        "import commonjs from '@rollup/plugin-commonjs';",
        "import resolve from '@rollup/plugin-node-resolve';",
        "import replace from '@rollup/plugin-replace';",
        "import esbuild from 'rollup-plugin-esbuild';",
        "import { verbaly } from '@verbaly/unplugin';",
        '',
        'export default {',
        "  input: 'src/main.tsx',",
        "  output: { dir: 'dist', format: 'es' },",
        '  plugins: [',
        '    verbaly.rollup(),',
        "    esbuild({ jsx: 'automatic' }),",
        "    replace({ 'process.env.NODE_ENV': '\"production\"', preventAssignment: true }),",
        "    resolve({ browser: true, extensions: ['.tsx', '.ts', '.js'] }),",
        '    commonjs(),',
        '  ],',
        '};',
      ),
    },
    build: ['pnpm', 'exec', 'rollup', '-c'],
  }),
  'bundler/esbuild': bundler('esbuild', {
    dev: ['esbuild'],
    config: {
      'build.mjs': lines(
        "import { build } from 'esbuild';",
        "import { verbaly } from '@verbaly/unplugin';",
        '',
        'await build({',
        "  entryPoints: ['src/main.tsx'],",
        '  bundle: true,',
        '  splitting: true,',
        "  format: 'esm',",
        "  jsx: 'automatic',",
        '  minify: true,',
        "  outdir: 'dist',",
        '  plugins: [verbaly.esbuild()],',
        '});',
      ),
    },
    build: ['node', 'build.mjs'],
  }),
  'agent/cycle': react({
    addDev: ['@verbaly/mcp', '@verbaly/studio'],
    builds: [{ steps: [] }],
    read: agent,
  }),
};
