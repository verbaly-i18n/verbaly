import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { describe, expect, it, vi } from 'vitest';
import webpack from 'webpack';
import { verbaly } from '../src/index';

// real builds: a bundler can refuse an import before any plugin hook sees it
const BUILD_TIMEOUT = 60_000;

function project(): string {
  const root = mkdtempSync(join(tmpdir(), 'verbaly-bundlers-'));
  mkdirSync(join(root, 'locales'));
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'verbaly.config.json'), JSON.stringify({ sourceLocale: 'en' }));
  writeFileSync(join(root, 'locales', 'en.json'), JSON.stringify({ hello: 'Hello' }));
  writeFileSync(join(root, 'locales', 'es.json'), JSON.stringify({ hello: 'Hola desde es' }));
  writeFileSync(
    join(root, 'src', 'main.js'),
    "import { t, setLocale } from 'verbaly/app';\nsetLocale('es').then(() => console.log(t('hello')));\n",
  );
  return root;
}

// every file the build wrote, so a locale module that never made it is a missing text
function emitted(dir: string): string {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => readFileSync(join(entry.parentPath, entry.name), 'utf8'))
    .join('\n');
}

describe('verbaly/app through a real bundler', () => {
  // Proved able to fail by importing the locales as virtual:verbaly/locale/* again.
  it(
    'builds with webpack, whose URI schemes refuse a virtual: import before any plugin',
    async () => {
      const root = project();
      const out = join(root, 'out');
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const stats = await new Promise<webpack.Stats>((resolve, reject) =>
        webpack(
          {
            mode: 'production',
            target: 'node',
            context: root,
            entry: './src/main.js',
            output: { path: out, filename: 'main.js' },
            externals: { verbaly: 'commonjs verbaly' },
            plugins: [verbaly.webpack({ root })],
          },
          (error, result) => (error || !result ? reject(error) : resolve(result)),
        ),
      );
      expect(stats.toString('errors-only').trim()).toBe('');
      expect(emitted(out)).toContain('Hola desde es');
    },
    BUILD_TIMEOUT,
  );

  it(
    'ships the project module with webpack when the app only imports an adapter',
    async () => {
      const root = project();
      const adapter = join(root, 'src', 'adapter.js');
      writeFileSync(adapter, "export const useT = () => globalThis[Symbol.for('verbaly.app')];\n");
      writeFileSync(
        join(root, 'src', 'main.js'),
        "import { useT } from '@verbaly/react';\nconsole.log(useT());\n",
      );
      const out = join(root, 'out');
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const stats = await new Promise<webpack.Stats>((resolve, reject) =>
        webpack(
          {
            mode: 'production',
            target: 'node',
            context: root,
            entry: './src/main.js',
            output: { path: out, filename: 'main.js' },
            externals: { verbaly: 'commonjs verbaly' },
            resolve: { alias: { '@verbaly/react$': adapter } },
            plugins: [verbaly.webpack({ root })],
          },
          (error, result) => (error || !result ? reject(error) : resolve(result)),
        ),
      );
      expect(stats.toString('errors-only').trim()).toBe('');
      expect(emitted(out)).toContain('Hola desde es');
    },
    BUILD_TIMEOUT,
  );

  it(
    'builds with esbuild, each language in a chunk of its own',
    async () => {
      const root = project();
      const out = join(root, 'out');
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      await build({
        absWorkingDir: root,
        entryPoints: ['src/main.js'],
        bundle: true,
        splitting: true,
        format: 'esm',
        outdir: out,
        external: ['verbaly'],
        logLevel: 'silent',
        plugins: [verbaly.esbuild({ root })],
      });
      expect(emitted(out)).toContain('Hola desde es');
    },
    BUILD_TIMEOUT,
  );

  it(
    'writes the types a fresh clone needs (0.79.0)',
    async () => {
      const root = project();
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      await build({
        absWorkingDir: root,
        entryPoints: ['src/main.js'],
        bundle: true,
        write: false,
        format: 'esm',
        external: ['verbaly'],
        logLevel: 'silent',
        plugins: [verbaly.esbuild({ root })],
      });
      expect(readFileSync(join(root, 'src', 'verbaly.d.ts'), 'utf8')).toContain('hello');
    },
    BUILD_TIMEOUT,
  );
});

describe('a text that travels with the code that shows it, whatever builds it', () => {
  const core = fileURLToPath(new URL('../../core/dist/index.js', import.meta.url));
  const ABOUT = "import { t } from 'verbaly/app';\nexport const view = (who) => t`About ${who}`;\n";
  const MAIN = `import { t, verbaly, setLocale, loadMessages } from 'verbaly/app';
(async () => {
  const { view } = await import('./about.js');
  const en = [t\`Welcome\`, t('hello'), view('Ana')];
  await setLocale('es');
  const es = [t\`Welcome\`, t('hello'), view('Ana')];
  const whole = Object.keys(await loadMessages('en')).length;
  console.log(JSON.stringify({ en, es, whole, from: verbaly.locale }));
})();
`;

  const builders: Record<string, (root: string, out: string) => Promise<unknown>> = {
    esbuild: (root, out) =>
      build({
        absWorkingDir: root,
        entryPoints: ['src/main.js'],
        bundle: true,
        splitting: true,
        format: 'esm',
        outdir: out,
        alias: { verbaly: core },
        logLevel: 'silent',
        plugins: [verbaly.esbuild({ root })],
      }),
    webpack: (root, out) =>
      new Promise((resolve, reject) =>
        webpack(
          {
            mode: 'production',
            target: 'node',
            context: root,
            entry: './src/main.js',
            output: { path: out, filename: 'main.js', chunkFilename: '[name].js' },
            optimization: { minimize: false, chunkIds: 'named' },
            resolve: { alias: { verbaly$: core } },
            plugins: [verbaly.webpack({ root })],
          },
          (error, stats) =>
            error || stats!.hasErrors()
              ? reject(error ?? new Error(stats!.toString('errors-only')))
              : resolve(stats),
        ),
      ),
  };

  it.each(Object.keys(builders))(
    'reads the same in both languages with %s, and the entry holds no text of a later screen',
    async (name) => {
      const root = project();
      const out = join(root, 'out');
      writeFileSync(join(root, 'package.json'), name === 'esbuild' ? '{ "type": "module" }' : '{}');
      writeFileSync(join(root, 'src', 'main.js'), MAIN);
      writeFileSync(join(root, 'src', 'about.js'), ABOUT);
      const { stableKey } = await import('@verbaly/compiler');
      const es = { hello: 'Hola', [stableKey('Welcome')]: 'Bienvenida' };
      writeFileSync(join(root, 'locales', 'es.json'), JSON.stringify(es));
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      await builders[name]!(root, out);
      expect(readFileSync(join(out, 'main.js'), 'utf8')).not.toContain('About {who}');
      const said = execFileSync(process.execPath, [join(out, 'main.js')], { encoding: 'utf8' });
      expect(JSON.parse(said)).toEqual({
        en: ['Welcome', 'Hello', 'About Ana'],
        // nobody translated the second one yet: it reads as the code says it
        es: ['Bienvenida', 'Hola', 'About Ana'],
        whole: 3,
        from: 'es',
      });
    },
    BUILD_TIMEOUT,
  );
});
