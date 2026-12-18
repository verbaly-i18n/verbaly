// the official starters, as their READMEs teach: what to create, install, wire and write
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Failure, pages, server, spa } from './read.mjs';

// the translator's half: what each source text becomes in the second language
export const TRANSLATIONS = {
  'Welcome back': 'Bienvenido de nuevo',
  'Hello {name}': 'Hola {name}',
  'You have new messages': 'Tienes mensajes nuevos',
  'You have {count | one: # message | other: # messages}':
    'Tienes {count | one: # mensaje | other: # mensajes}',
  'Total: {total:currency/EUR}': 'Total: {total:currency/EUR}',
  'Updated {days:relative/day}': 'Actualizado {days:relative/day}',
  'Read the <a>terms</a> before you go on': 'Lee los <a>términos</a> antes de seguir',
  'Only {left | one: # seat | other: # seats} left':
    'Solo {left | one: queda # plaza | other: quedan # plazas}',
  'Ask <b>Ada</b> for help': 'Pide ayuda a <b>Ada</b>',
};

export const lines = (...rows) => `${rows.join('\n')}\n`;

// a starter that changed shape fails here, by name, instead of building the template untouched
export function edit(dir, file, pairs) {
  const path = join(dir, file);
  let code = readFileSync(path, 'utf8');
  for (const [from, to] of pairs) {
    if (!code.includes(from)) throw new Failure('wire', `${file} has no "${from}" to edit`);
    code = code.replace(from, to);
  }
  writeFileSync(path, code);
}

export const VITE_PLUGIN = [
  ['import ', "import verbaly from '@verbaly/vite';\nimport "],
  ['plugins: [', 'plugins: [verbaly(), '],
];

export const HOSTS = {
  'vite-react': {
    create: ['create-vite@latest', 'app', '--template', 'react-ts', '--no-interactive'],
    createFlags: ['--no-immediate'],
    add: ['verbaly', '@verbaly/react', '@verbaly/vite'],
    show: ['vite', 'react'],
    wire: (dir) => edit(dir, 'vite.config.ts', VITE_PLUGIN),
    files: {
      'src/App.tsx': lines(
        "import { useLocale, useT } from '@verbaly/react';",
        '',
        'export default function App() {',
        '  const t = useT();',
        '  const [, setLocale] = useLocale();',
        "  const name = 'Ada';",
        '  return (',
        '    <main>',
        '      <h1>{t`Welcome back`}</h1>',
        '      <p>{t`Hello ${name}`}</p>',
        "      <button data-switch onClick={() => setLocale('es')}>es</button>",
        '    </main>',
        '  );',
        '}',
      ),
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
    builds: [{ steps: [['pnpm', 'run', 'build']] }],
    read: spa,
  },
  'vite-vue': {
    create: ['create-vite@latest', 'app', '--template', 'vue-ts', '--no-interactive'],
    createFlags: ['--no-immediate'],
    add: ['verbaly', '@verbaly/vue', '@verbaly/vite'],
    show: ['vite', 'vue'],
    wire: (dir) => edit(dir, 'vite.config.ts', VITE_PLUGIN),
    files: {
      'src/App.vue': lines(
        '<script setup lang="ts">',
        "import { useLocale, useT } from '@verbaly/vue';",
        'const t = useT();',
        'const locale = useLocale();',
        "const name = 'Ada';",
        '</script>',
        '',
        '<template>',
        '  <main>',
        '    <h1>{{ t`Welcome back` }}</h1>',
        '    <p>{{ t`Hello ${name}` }}</p>',
        '    <button data-switch @click="locale = \'es\'">es</button>',
        '  </main>',
        '</template>',
      ),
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
    builds: [{ steps: [['pnpm', 'run', 'build']] }],
    read: spa,
  },
  'vite-svelte': {
    create: ['create-vite@latest', 'app', '--template', 'svelte-ts', '--no-interactive'],
    createFlags: ['--no-immediate'],
    add: ['verbaly', '@verbaly/svelte', '@verbaly/vite'],
    show: ['vite', 'svelte'],
    wire: (dir) => edit(dir, 'vite.config.ts', VITE_PLUGIN),
    files: {
      'src/App.svelte': lines(
        '<script lang="ts">',
        "  import { useLocale, useT } from '@verbaly/svelte';",
        '  const t = useT();',
        '  const locale = useLocale();',
        "  const name = 'Ada';",
        '</script>',
        '',
        '<main>',
        '  <h1>{$t`Welcome back`}</h1>',
        '  <p>{$t`Hello ${name}`}</p>',
        "  <button data-switch onclick={() => locale.set('es')}>es</button>",
        '</main>',
      ),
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
    builds: [
      {
        steps: [
          ['pnpm', 'run', 'check'],
          ['pnpm', 'run', 'build'],
        ],
      },
    ],
    read: spa,
  },
  sveltekit: {
    create: ['sv@latest', 'create', 'app', '--template', 'minimal', '--types', 'ts'],
    createFlags: ['--no-add-ons', '--no-install'],
    add: ['verbaly', '@verbaly/sveltekit', '@verbaly/svelte', '@verbaly/vite'],
    show: ['@sveltejs/kit', 'svelte', 'vite'],
    wire: (dir) => {
      edit(dir, 'vite.config.ts', VITE_PLUGIN);
      edit(dir, 'src/app.html', [
        ['<html lang="en">', '<html lang="%verbaly.lang%" dir="%verbaly.dir%">'],
      ]);
      edit(dir, 'src/app.d.ts', [
        ['// interface Locals {}', 'interface Locals {\n\t\t\tverbalyLocale: string;\n\t\t}'],
      ]);
    },
    files: {
      'src/hooks.server.ts': lines(
        "import { verbalyHandle } from '@verbaly/sveltekit';",
        "import { locales, routing } from 'verbaly/app';",
        '',
        'export const handle = verbalyHandle({ locales, routing });',
      ),
      'src/routes/+layout.server.ts': lines(
        'export const load = ({ locals }) => ({ locale: locals.verbalyLocale });',
      ),
      'src/routes/+layout.ts': lines(
        "import { createRequestInstance } from 'verbaly/app';",
        '',
        'export const load = async ({ data }) => ({',
        '  ...data,',
        '  verbaly: await createRequestInstance(data.locale),',
        '});',
      ),
      'src/routes/+layout.svelte': lines(
        '<script>',
        "  import { provideVerbaly } from '@verbaly/svelte';",
        '',
        '  let { data, children } = $props();',
        '  // svelte-ignore state_referenced_locally',
        '  provideVerbaly(data.verbaly);',
        '</script>',
        '',
        '{@render children()}',
      ),
      'src/routes/+page.svelte': lines(
        '<script lang="ts">',
        "  import { useT } from '@verbaly/svelte';",
        '  const t = useT();',
        "  const name = 'Ada';",
        '</script>',
        '',
        '<h1>{$t`Welcome back`}</h1>',
        '<p>{$t`Hello ${name}`}</p>',
      ),
    },
    builds: [
      {
        steps: [
          ['pnpm', 'run', 'check'],
          ['pnpm', 'run', 'build'],
        ],
      },
    ],
    read: server((port) => [
      'node_modules/vite/bin/vite.js',
      'preview',
      '--port',
      String(port),
      '--strictPort',
    ]),
  },
  next: {
    create: ['create-next-app@latest', 'app', '--yes', '--use-pnpm', '--disable-git'],
    createFlags: ['--no-agent-feedback', '--skip-install'],
    add: ['verbaly', '@verbaly/next', '@verbaly/react'],
    show: ['next', 'react'],
    wire: (dir) =>
      edit(dir, 'next.config.ts', [
        ['import ', "import { withVerbaly } from '@verbaly/next';\nimport "],
        ['export default nextConfig;', 'export default withVerbaly(nextConfig);'],
      ]),
    files: {
      'app/layout.tsx': lines(
        "import { getRequestLocale, getVerbalyProps } from '@verbaly/next/server';",
        "import { VerbalyProvider } from '@verbaly/next/client';",
        "import { localeDirection } from 'verbaly';",
        '',
        'export const instant = false;',
        '',
        'export default async function RootLayout({ children }: { children: React.ReactNode }) {',
        '  const locale = await getRequestLocale();',
        '  const props = await getVerbalyProps();',
        '  return (',
        '    <html lang={locale} dir={localeDirection(locale)}>',
        '      <body>',
        '        <VerbalyProvider {...props}>{children}</VerbalyProvider>',
        '      </body>',
        '    </html>',
        '  );',
        '}',
      ),
      'app/page.tsx': lines(
        "import { getT } from '@verbaly/next/server';",
        "import { Counter } from './counter';",
        '',
        'export default async function Page() {',
        '  const t = await getT();',
        "  const name = 'Ada';",
        '  return (',
        '    <main>',
        '      <h1>{t`Welcome back`}</h1>',
        '      <p>{t`Hello ${name}`}</p>',
        '      <Counter />',
        '    </main>',
        '  );',
        '}',
      ),
      'app/counter.tsx': lines(
        "'use client';",
        "import { useT } from '@verbaly/next/client';",
        '',
        'export function Counter() {',
        '  const t = useT();',
        '  return <p>{t`You have new messages`}</p>;',
        '}',
      ),
    },
    painted: { en: ['You have new messages'], es: ['Tienes mensajes nuevos'] },
    builds: [
      { label: 'turbopack', steps: [['pnpm', 'run', 'build']] },
      { label: 'webpack', steps: [['pnpm', 'exec', 'next', 'build', '--webpack']] },
    ],
    read: server((port) => ['node_modules/next/dist/bin/next', 'start', '-p', String(port)]),
  },
  nuxt: {
    create: ['nuxi@latest', 'init', 'app', '--template', 'minimal', '--packageManager', 'pnpm'],
    createFlags: ['--gitInit', 'false', '--install', 'false'],
    add: ['verbaly', '@verbaly/nuxt', '@verbaly/vue'],
    show: ['nuxt', 'vue'],
    wire: (dir) =>
      edit(dir, 'nuxt.config.ts', [
        ['defineNuxtConfig({', "defineNuxtConfig({\n  modules: ['@verbaly/nuxt'],"],
      ]),
    files: {
      'app/app.vue': lines(
        '<script setup lang="ts">',
        "import { useT } from '@verbaly/vue';",
        'const t = useT();',
        "const name = 'Ada';",
        '</script>',
        '',
        '<template>',
        '  <main>',
        '    <h1>{{ t`Welcome back` }}</h1>',
        '    <p>{{ t`Hello ${name}` }}</p>',
        '  </main>',
        '</template>',
      ),
    },
    builds: [{ steps: [['pnpm', 'run', 'build']] }],
    read: server(() => ['.output/server/index.mjs']),
  },
  astro: {
    create: ['create-astro@latest', 'app', '--template', 'minimal', '--no-install', '--no-git'],
    createFlags: ['--skip-houston', '--yes'],
    add: ['verbaly', '@verbaly/astro'],
    show: ['astro'],
    wire: (dir) =>
      edit(dir, 'astro.config.mjs', [
        ['import ', "import verbaly from '@verbaly/astro';\nimport "],
        [
          'defineConfig({',
          "defineConfig({\n  integrations: [verbaly()],\n  i18n: { locales: ['en', 'es'], defaultLocale: 'en' },",
        ],
      ]),
    files: {
      'src/components/Greeting.astro': lines(
        '---',
        "import { createRequestInstance, sourceLocale } from 'verbaly/app';",
        '',
        'const { t } = await createRequestInstance(Astro.currentLocale ?? sourceLocale);',
        "const name = 'Ada';",
        '---',
        '',
        '<h1>{t`Welcome back`}</h1>',
        '<p>{t`Hello ${name}`}</p>',
      ),
      'src/pages/index.astro': lines(
        '---',
        "import Greeting from '../components/Greeting.astro';",
        '---',
        '',
        '<html lang="en"><body><Greeting /></body></html>',
      ),
      'src/pages/es/index.astro': lines(
        '---',
        "import Greeting from '../../components/Greeting.astro';",
        '---',
        '',
        '<html lang="es"><body><Greeting /></body></html>',
      ),
    },
    builds: [{ steps: [['pnpm', 'run', 'build']] }],
    read: pages({ en: 'dist/index.html', es: 'dist/es/index.html' }),
  },
};
