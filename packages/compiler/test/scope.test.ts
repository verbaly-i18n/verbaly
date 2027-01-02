import fs, { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { resolveConfig } from '../src/config/config';
import {
  createOutsideCheck,
  filesOutsideInclude,
  formatOutside,
  reportOutsideInclude,
} from '../src/scan/scope';

// a project that names its folders: one it never named is outside, and its texts are lost
const OWN = ['{src,app}/**/*.{ts,tsx}'];

// create-next-app with no src/, plus shadcn
function nextLayout(): string {
  const root = mkdtempSync(join(tmpdir(), 'verbaly-scope-'));
  mkdirSync(join(root, 'app'));
  mkdirSync(join(root, 'components'));
  mkdirSync(join(root, 'node_modules', 'lib'), { recursive: true });
  writeFileSync(join(root, 'app', 'page.tsx'), 'export const p = () => <h1>{t`Welcome`}</h1>;\n');
  writeFileSync(
    join(root, 'components', 'save.tsx'),
    "'use client';\nexport function Save() { const t = useT(); return <button>{t`Save changes`}</button>; }\n",
  );
  writeFileSync(join(root, 'node_modules', 'lib', 'x.js'), 'export const x = t`vendored`;\n');
  return root;
}

const SAVE = 'export function Save() { return <button>{t`Save changes`}</button>; }\n';

describe('a file outside include that writes t`…`', () => {
  it('is found, with the include pattern that would cover it', () => {
    const root = nextLayout();
    const cfg = resolveConfig({ root, include: OWN });
    const found = createOutsideCheck(cfg)(SAVE, join(root, 'components', 'save.tsx'));
    expect(found?.pattern).toBe('components/**/*.{js,jsx,ts,tsx,mjs,mts,cjs,cts,svelte,vue,astro}');
    expect(formatOutside(cfg, found!)).toContain(
      'components/save.tsx uses t`…` outside the include of your verbaly config',
    );
    expect(formatOutside(cfg, found!)).toContain('show in en in every language');
  });

  it('names a file at the root by itself', () => {
    const root = nextLayout();
    const code = 'export const banner = t`Maintenance tonight`;\n';
    const found = createOutsideCheck(resolveConfig({ root, include: OWN }))(
      code,
      join(root, 'middleware.ts'),
    );
    expect(found?.pattern).toBe('middleware.ts');
  });

  it('is only a real tagged template: text that mentions one is not', () => {
    const root = nextLayout();
    const check = createOutsideCheck(resolveConfig({ root, include: OWN }));
    const prose = "export const tip = 'wrap text in t`…` to translate it';\n";
    expect(check(prose, join(root, 'components', 'docs.tsx'))).toBeUndefined();
  });

  it('says nothing about a file the config includes or excludes on purpose', () => {
    const root = nextLayout();
    const cfg = resolveConfig({ root, include: OWN, exclude: ['components/stories/**'] });
    const check = createOutsideCheck(cfg);
    expect(check(SAVE, join(root, 'app', 'save.tsx'))).toBeUndefined();
    expect(check(SAVE, join(root, 'components', 'stories', 'save.tsx'))).toBeUndefined();
    // a linked package outside the project is not the project's source
    expect(check(SAVE, join(root, '..', 'elsewhere', 'save.tsx'))).toBeUndefined();
  });

  it('says nothing when scanning is off on purpose, the docs-site setup', () => {
    const root = nextLayout();
    const check = createOutsideCheck(resolveConfig({ root, include: [] }));
    expect(check(SAVE, join(root, 'components', 'save.tsx'))).toBeUndefined();
  });

  it('is said once per file, however often a config is evaluated', async () => {
    const root = nextLayout();
    const cfg = resolveConfig({ root, include: OWN });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await reportOutsideInclude(cfg);
    await reportOutsideInclude(cfg);
    const said = warn.mock.calls
      .flat()
      .filter((line) => String(line).includes('components/save.tsx'));
    expect(said).toHaveLength(1);
    warn.mockRestore();
  });

  it('is said for the one file somebody saved, which no start has seen', async () => {
    const root = nextLayout();
    const cfg = resolveConfig({ root, include: OWN });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const late = join(root, 'components', 'late.tsx');
    writeFileSync(late, SAVE);
    writeFileSync(join(root, 'components', 'plain.tsx'), 'export const n = 1;\n');
    mkdirSync(join(root, 'build'));
    writeFileSync(join(root, 'build', 'late.js'), 'export const s = t`Save changes`;\n');
    for (const file of [
      'components/late.tsx',
      'components/plain.tsx',
      'build/late.js',
      'gone.ts',
    ]) {
      await reportOutsideInclude(cfg, join(root, file));
    }
    await reportOutsideInclude(cfg, late);
    const said = warn.mock.calls.flat().map(String);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('components/late.tsx uses t`…` outside the include');
    warn.mockRestore();
  });

  it('is a folder the default leaves out by its name, with a line that takes it in', async () => {
    const root = nextLayout();
    mkdirSync(join(root, 'stories'));
    writeFileSync(join(root, 'stories', 'card.tsx'), SAVE);
    const cfg = resolveConfig({ root });
    const [found, ...rest] = await filesOutsideInclude(cfg);
    expect(rest).toEqual([]);
    expect(formatOutside(cfg, found!)).toContain("set include: ['**/*.{js");
    expect(found?.pattern).toMatch(/^stories\//);
    const own = resolveConfig({ root, exclude: ['stories/**'] });
    expect(await filesOutsideInclude(own)).toEqual([]);
    const taken = resolveConfig({ root, include: [...cfg.include, found!.pattern] });
    expect(await filesOutsideInclude(taken)).toEqual([]);
  });

  it('is never a file of a dot folder, where an agent keeps a copy of the app', async () => {
    const root = nextLayout();
    const copy = join(root, '.claude', 'worktrees', 'fix', 'src');
    mkdirSync(copy, { recursive: true });
    writeFileSync(join(copy, 'save.tsx'), SAVE);
    const cfg = resolveConfig({ root, include: OWN });
    expect(await filesOutsideInclude(cfg, join(copy, 'save.tsx'))).toEqual([]);
  });

  it('is nobody where the project left include out, and the app is not read twice', async () => {
    const root = nextLayout();
    const cfg = resolveConfig({ root });
    const read = vi.spyOn(fs, 'readFileSync');
    syncBuiltinESMExports();
    try {
      expect(await filesOutsideInclude(cfg)).toEqual([]);
      expect(await filesOutsideInclude(cfg, join(root, 'components', 'save.tsx'))).toEqual([]);
      expect(read).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
      syncBuiltinESMExports();
    }
  });

  it('is listed for doctor across the project, never inside node_modules', async () => {
    const root = nextLayout();
    const found = await filesOutsideInclude(resolveConfig({ root, include: OWN }));
    const files = found.map((entry) => entry.file.replaceAll('\\', '/'));
    expect(files).toEqual([join(root, 'components', 'save.tsx').replaceAll('\\', '/')]);
  });

  // every build and dev server runs this at start: the scan already reads what include covers
  it('never reads a file the config includes or excludes', async () => {
    const root = nextLayout();
    mkdirSync(join(root, 'components', 'stories'));
    writeFileSync(join(root, 'components', 'stories', 'card.tsx'), SAVE);
    const cfg = resolveConfig({ root, include: OWN, exclude: ['components/stories/**'] });
    const read = vi.spyOn(fs, 'readFileSync');
    syncBuiltinESMExports();
    try {
      const found = await filesOutsideInclude(cfg);
      const paths = read.mock.calls.map(([path]) => String(path).replaceAll('\\', '/'));
      expect(paths.filter((path) => path.endsWith('/app/page.tsx'))).toEqual([]);
      expect(paths.filter((path) => path.endsWith('/stories/card.tsx'))).toEqual([]);
      expect(found.map((entry) => entry.pattern)).toEqual([
        'components/**/*.{js,jsx,ts,tsx,mjs,mts,cjs,cts,svelte,vue,astro}',
      ]);
    } finally {
      read.mockRestore();
      syncBuiltinESMExports();
    }
  });
});
