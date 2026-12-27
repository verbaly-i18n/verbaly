import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { resolveConfig } from '../src/config/config';
import { generateRuntimeModule } from '../src/emit/codegen';

// esbuild runs twice against the real core build, so this file pays for a bundler, not a unit
const BUNDLE_TIMEOUT = 30_000;

const coreDist = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'core',
  'dist',
  'index.js',
);

// a codegen assertion proves the import is not written; only a real bundle proves it is not shipped
async function weigh(opts: { icu?: boolean; relative?: boolean }): Promise<{
  bytes: number;
  code: string;
}> {
  const dir = mkdtempSync(join(tmpdir(), 'verbaly-icu-'));
  try {
    mkdirSync(join(dir, 'locale'), { recursive: true });
    writeFileSync(join(dir, 'locale', 'en.js'), 'export default { a: "Hi" };\n');
    writeFileSync(join(dir, 'locale', 'es.js'), 'export default { a: "Hola" };\n');
    const cfg = resolveConfig({ root: dir, sourceLocale: 'en', locales: ['en', 'es'] });
    writeFileSync(
      join(dir, 'runtime.js'),
      generateRuntimeModule(cfg, { ...opts, localeImport: (l) => `./locale/${l}.js` }),
    );
    writeFileSync(join(dir, 'app.js'), "import { t } from './runtime.js';\nconsole.log(t('a'));\n");

    const result = await build({
      entryPoints: [join(dir, 'app.js')],
      bundle: true,
      minify: true,
      format: 'esm',
      platform: 'browser',
      write: false,
      alias: { verbaly: coreDist },
    });
    const code = result.outputFiles[0]!.text;
    return { bytes: gzipSync(Buffer.from(code), { level: 9 }).length, code };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('the ICU parser is weight an app opts into', { timeout: BUNDLE_TIMEOUT }, () => {
  it('is not in the bundle of an app whose catalogs never use it', async () => {
    const off = await weigh({});
    const on = await weigh({ icu: true });

    // the "offset:" literal lives only in parseIcu: the runtime reads node.offset, never the text
    expect(off.code).not.toContain('"offset:"');
    expect(on.code).toContain('"offset:"');
    expect(on.bytes).toBeGreaterThan(off.bytes);
  });

  it('costs enough to be worth not shipping', async () => {
    const off = await weigh({});
    const on = await weigh({ icu: true });
    // measured at 544 B when this landed: the floor guards the claim, not the exact number
    expect(on.bytes - off.bytes).toBeGreaterThan(400);
  });
});

describe('relative time is weight an app opts into', { timeout: BUNDLE_TIMEOUT }, () => {
  it('is not in the bundle of an app whose catalogs never write it', async () => {
    const off = await weigh({});
    const on = await weigh({ relative: true });

    // the minifier rewrites 2592000 as 2592e3, so the marker is what it becomes, verified both ways
    expect(off.code).not.toContain('RelativeTimeFormat');
    expect(off.code).not.toContain('2592e3');
    expect(on.code).toContain('RelativeTimeFormat');
    expect(on.code).toContain('2592e3');
    expect(on.bytes).toBeGreaterThan(off.bytes);
  });

  it('costs enough to be worth not shipping', async () => {
    const off = await weigh({});
    const on = await weigh({ relative: true });
    // measured at 318 B when this landed: the floor guards the claim, not the exact number
    expect(on.bytes - off.bytes).toBeGreaterThan(220);
  });
});

// Turbopack keeps a file whole: what sits beside the exports there is in every page it builds
describe('the files core ships as', () => {
  const dist = dirname(coreDist);
  const read = (file: string): string => readFileSync(join(dist, file), 'utf8');

  it('has an index that only passes on what other files hold', () => {
    const statements = read('index.js').replace(/^import .*;$|^export \{[^}]*\};$|^\/\/.*$/gm, '');
    expect(statements.trim()).toBe('');
  });

  it('brings a format only through createVerbaly, or through the module of all of them', () => {
    const holders = readdirSync(dist).filter(
      (file) =>
        file.endsWith('.js') &&
        file !== 'index.js' &&
        /from "\.\/(?:numbers|dates|lists|relative)\.js"/.test(read(file)),
    );
    expect(holders.sort()).toEqual(['formats.js', 'verbaly.js']);
  });
});
