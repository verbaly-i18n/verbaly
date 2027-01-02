// the official starters, as their READMEs teach: `verbaly init` connects, a person writes text
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Failure, pages, server, spa } from './read.mjs';

// the translator's half: what each source text becomes in the second language
export const TRANSLATIONS = {
  'Welcome back': 'Bienvenido de nuevo',
  'Hello {name}': 'Hola {name}',
  'You have new messages': 'Tienes mensajes nuevos',
  'Free for everyone': 'Gratis para todos',
  'New this <b>month</b>': 'Novedad de este <b>mes</b>',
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

export const HOSTS = {
  'vite-react': {
    create: ['create-vite@latest', 'app', '--template', 'react-ts', '--no-interactive'],
    createFlags: ['--no-immediate'],
    add: ['verbaly', '@verbaly/react', '@verbaly/vite'],
    show: ['vite', 'react'],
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
    },
    builds: [{ steps: [['pnpm', 'run', 'build']] }],
    read: spa,
  },
  'vite-vue': {
    create: ['create-vite@latest', 'app', '--template', 'vue-ts', '--no-interactive'],
    createFlags: ['--no-immediate'],
    add: ['verbaly', '@verbaly/vue', '@verbaly/vite'],
    show: ['vite', 'vue'],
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
    },
    builds: [{ steps: [['pnpm', 'run', 'build']] }],
    read: spa,
  },
  'vite-svelte': {
    create: ['create-vite@latest', 'app', '--template', 'svelte-ts', '--no-interactive'],
    createFlags: ['--no-immediate'],
    add: ['verbaly', '@verbaly/svelte', '@verbaly/vite'],
    show: ['vite', 'svelte'],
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
    files: {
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
    read: server(
      (port) => [
        'node_modules/vite/bin/vite.js',
        'preview',
        '--port',
        String(port),
        '--strictPort',
      ],
      { announces: true },
    ),
  },
  next: {
    create: ['create-next-app@latest', 'app', '--yes', '--use-pnpm', '--disable-git'],
    createFlags: ['--no-agent-feedback', '--skip-install'],
    add: ['verbaly', '@verbaly/next', '@verbaly/react'],
    show: ['next', 'react'],
    files: {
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
    files: {
      'app/app.vue': lines(
        '<script setup lang="ts">',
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
    read: server(() => ['.output/server/index.mjs'], { announces: true }),
  },
  astro: {
    create: ['create-astro@latest', 'app', '--template', 'minimal', '--no-install', '--no-git'],
    createFlags: ['--skip-houston', '--yes'],
    add: ['verbaly', '@verbaly/astro'],
    show: ['astro'],
    wire: (dir) =>
      edit(dir, 'astro.config.mjs', [
        [
          'defineConfig({',
          "defineConfig({\n  i18n: { locales: ['en', 'es'], defaultLocale: 'en' },",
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
