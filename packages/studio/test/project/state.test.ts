import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { check, resolveConfig, status, type ResolvedConfig } from '@verbaly/compiler';
import { buildState } from '../../src/project/state';

// the real ones, watched: what a read of the project asks the compiler for
vi.mock('@verbaly/compiler', async (original) => {
  const real = await original<typeof import('@verbaly/compiler')>();
  return { ...real, check: vi.fn(real.check), status: vi.fn(real.status) };
});

const made: string[] = [];

function project(drafts: Record<string, string[]> = {}): ResolvedConfig {
  const root = mkdtempSync(join(tmpdir(), 'verbaly-studio-'));
  made.push(root);
  const dir = join(root, 'locales');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'en.json'), JSON.stringify({ hello: 'Hello', bye: 'Bye' }, null, 2));
  writeFileSync(join(dir, 'es.json'), JSON.stringify({ hello: 'Hola', bye: 'Adios' }, null, 2));
  writeFileSync(join(dir, 'de.json'), JSON.stringify({ hello: 'Hallo', bye: 'Tschuss' }, null, 2));
  writeFileSync(join(dir, '.verbaly-drafts.json'), JSON.stringify(drafts, null, 2) + '\n');
  return resolveConfig({ root, dir: 'locales', sourceLocale: 'en', locales: ['en', 'es', 'de'] });
}

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('buildState', () => {
  // Studio is what you open to fix a broken catalog, so one must not take the panel down.
  it('reports a catalog it cannot parse instead of throwing', async () => {
    const cfg = project();
    writeFileSync(join(cfg.dir, 'de.json'), '{ not json');

    const state = await buildState(cfg);
    expect(state.catalogs.de).toEqual({});
    expect(state.catalogs.es).toEqual({ hello: 'Hola', bye: 'Adios' });
    expect(state.problems.map((p) => p.scope)).toContain('de');
  });

  // Proved able to fail by leaving the verdict out: with thousands of texts it doubled the wait.
  it('judges every text once, for the list and for the counts', async () => {
    vi.mocked(check).mockClear();
    vi.mocked(status).mockClear();
    await buildState(project());
    expect(vi.mocked(check)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(status).mock.calls[0]![6]).toBe(vi.mocked(check).mock.results[0]!.value);
  });

  // include: [] is off, not "scanned and found none", and the panel says different things.
  it('says whether the project is scanned at all', async () => {
    const scanned = await buildState(project());
    expect(scanned.scanning).toBe(true);

    const cfg = project();
    const state = await buildState({ ...cfg, include: [] });
    expect(state.scanning).toBe(false);
  });

  // Proved able to fail by handing check()'s own unknown array through untouched.
  it('never sends the absolute path of the project to the browser', async () => {
    const cfg = project();
    mkdirSync(join(cfg.root, 'src'), { recursive: true });
    writeFileSync(join(cfg.root, 'src', 'app.ts'), "export const a = t('nope');");

    const state = await buildState(cfg);
    expect(state.check.unknown.map((entry) => entry.key)).toEqual(['nope']);
    expect(state.check.unknown[0]!.files).toEqual(['src/app.ts']);
  });

  // Proved able to fail by relativizing unknown only: extra carries the absolute path through.
  it('sends the files of a key only a translation has as project paths too', async () => {
    const cfg = project();
    writeFileSync(
      join(cfg.dir, 'es.json'),
      JSON.stringify({ hello: 'Hola', bye: 'Adios', solo: 'Solo' }),
    );
    mkdirSync(join(cfg.root, 'src'), { recursive: true });
    writeFileSync(join(cfg.root, 'src', 'app.ts'), "export const a = t('solo');");

    const state = await buildState(cfg);
    expect(state.check.extra).toEqual([{ locale: 'es', key: 'solo', files: ['src/app.ts'] }]);
  });
});

describe('buildState degrades on every file it reads, not just the catalogs', () => {
  // Proved able to fail by calling loadDrafts directly: it throws and the whole panel 500s.
  it('reports a state sidecar it cannot parse instead of throwing', async () => {
    const cfg = project();
    writeFileSync(join(cfg.root, 'verbaly.lock'), '{ not json');

    const state = await buildState(cfg);
    expect(state.drafts).toEqual({});
    expect(state.problems.map((p) => p.scope)).toContain('verbaly.lock');
  });

  // Proved able to fail by pushing the file registry.parseErrors() reports, which is absolute.
  it('names an unparseable source file by its path inside the project', async () => {
    const cfg = project();
    mkdirSync(join(cfg.root, 'src'), { recursive: true });
    writeFileSync(join(cfg.root, 'src', 'bad.ts'), 'const = ;;;\n');

    const state = await buildState(cfg);
    expect(state.problems.map((p) => p.scope)).toContain('src/bad.ts');
  });
});

// Proved able to fail by dropping the existsSync check: --root at a typo reported nothing at all.
it('says so when there are no catalogs where it was pointed', async () => {
  const root = mkdtempSync(join(tmpdir(), 'verbaly-studio-empty-'));
  made.push(root);
  const cfg = resolveConfig({ root, dir: 'locales', sourceLocale: 'en', locales: ['en', 'es'] });

  const state = await buildState(cfg);
  expect(state.problems.map((p) => p.scope)).toContain('locales');
  expect(state.problems[0]!.message).toContain('check --root');
});

// the runtime keeps locales in a map with no prototype, and the panel reads the same names
describe('a locale named __proto__', () => {
  // Proved able to fail with {} as the map: the panel got neither its catalog nor its triage.
  it('reaches the panel with its catalog and its triage', async () => {
    const root = mkdtempSync(join(tmpdir(), 'verbaly-studio-proto-'));
    made.push(root);
    const dir = join(root, 'locales');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'en.json'), JSON.stringify({ hello: 'Hello' }));
    writeFileSync(join(dir, '__proto__.json'), JSON.stringify({ hello: 'Hola' }));
    const cfg = resolveConfig({ root, dir: 'locales', sourceLocale: 'en', include: [] });
    const sent = JSON.parse(JSON.stringify(await buildState(cfg))) as {
      locales: string[];
      catalogs: Record<string, unknown>;
      triage: Record<string, unknown>;
    };
    expect(sent.locales).toEqual(['en', '__proto__']);
    expect(Object.hasOwn(sent.catalogs, '__proto__')).toBe(true);
    expect(sent.catalogs['__proto__']).toEqual({ hello: 'Hola' });
    expect(Object.hasOwn(sent.triage, '__proto__')).toBe(true);
  });
});
