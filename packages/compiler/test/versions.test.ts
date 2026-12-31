import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCli } from '../src/cli/run';
import { runInProject } from '../src/cli/shell';
import { loadConfig } from '../src/config/config';
import { ownVersion } from '../src/config/host';
import { mixedVersions, upgradable, upgradeCommand } from '../src/config/versions';
import { doctor } from '../src/project/doctor';
import { formatUpgrade, upgrade } from '../src/project/upgrade';

// no test starts a package manager
vi.mock('../src/cli/shell', () => ({ runInProject: vi.fn() }));

type Packages = Record<string, string>;

function put(root: string, installed: Packages): void {
  for (const [name, version] of Object.entries(installed)) {
    const dir = join(root, 'node_modules', name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, version }));
  }
}

function project(
  installed: Packages,
  { ranges, files = {}, ...pkg }: Record<string, unknown> & { files?: Packages } = {},
): string {
  const root = mkdtempSync(join(tmpdir(), 'verbaly-versions-'));
  const deps = Object.fromEntries(Object.entries(installed).map(([name, v]) => [name, `^${v}`]));
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify({ dependencies: ranges ?? deps, ...pkg }),
  );
  for (const [file, text] of Object.entries(files)) writeFileSync(join(root, file), text);
  put(root, installed);
  return root;
}

const versionsOf = async (root: string) => {
  const cfg = await loadConfig(root, { sourceLocale: 'en' });
  return (await doctor(cfg)).entries.filter((entry) => entry.check === 'versions');
};

beforeEach(() => {
  for (const name of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, name).mockImplementation(() => {});
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(runInProject).mockReset();
  process.exitCode = undefined;
});
const said = (name: 'log' | 'warn' | 'error'): string =>
  vi.mocked(console[name]).mock.calls.flat().join('\n');

describe('packages of one release, installed from two', () => {
  it.each<[string, Packages]>([
    ['the same version', { verbaly: '0.108.0', '@verbaly/vite': '0.108.0' }],
    ['a fix of the same release', { verbaly: '0.86.1', '@verbaly/vite': '0.86.2' }],
    ['one package', { verbaly: '0.108.0' }],
    ['none', {}],
  ])('reads %s as one', (_, installed) => {
    expect(mixedVersions(installed)).toBeUndefined();
  });

  it.each<[string, Packages, string | undefined]>([
    ['0.104.0', { '@verbaly/vite': '0.108.0' }, '@verbaly/vite 0.108.0'],
    ['0.9.0', { '@verbaly/vite': '0.10.0' }, '@verbaly/vite 0.10.0'],
    ['0.108.0', { '@verbaly/vite': '1.0.0' }, '@verbaly/vite 1.0.0'],
    ['1.2.0', { '@verbaly/vite': '0.108.0' }, undefined],
    ['0.108.0', { '@verbaly/react': '0.104.0' }, undefined],
  ])('says whether anything is ahead of verbaly %s', (verbaly, others, ahead) => {
    const mixed = mixedVersions({ verbaly, ...others })!;
    expect(mixed.ahead).toBe(ahead);
    expect(mixed.shown).toContain(`verbaly ${verbaly}`);
  });

  it('is an error in doctor where verbaly is behind, with the command that moves them', async () => {
    const [entry] = await versionsOf(project({ verbaly: '0.104.0', '@verbaly/vite': '0.108.0' }));
    expect(entry).toMatchObject({
      level: 'error',
      fix: expect.stringContaining('verbaly upgrade'),
    });
    expect(entry!.message).toContain('@verbaly/vite 0.108.0 is ahead of verbaly 0.104.0');
  });

  it('is a warning in doctor where another package is behind', async () => {
    const [entry] = await versionsOf(project({ verbaly: '0.108.0', '@verbaly/react': '0.104.0' }));
    expect(entry!.level).toBe('warn');
  });

  it('says the version where they agree, and nothing where none is on disk', async () => {
    const [entry] = await versionsOf(project({ verbaly: '0.108.0', '@verbaly/vite': '0.108.0' }));
    expect(entry).toMatchObject({ level: 'ok', message: '2 Verbaly packages at 0.108.0' });
    expect(await versionsOf(project({}, { ranges: { verbaly: '^0.108.0' } }))).toEqual([]);
  });

  it('finds a package hoisted to the root of a workspace', async () => {
    const root = project({ verbaly: '0.104.0', '@verbaly/vite': '0.108.0' });
    const app = join(root, 'apps', 'web');
    mkdirSync(app, { recursive: true });
    const deps = { verbaly: '^0.104.0', '@verbaly/vite': '^0.108.0' };
    writeFileSync(join(app, 'package.json'), JSON.stringify({ dependencies: deps }));
    expect((await versionsOf(app))[0]!.level).toBe('error');
  });

  it('is said by a build, once, with the command of the package manager', async () => {
    const root = project({ verbaly: '0.1.0' }, { packageManager: 'pnpm@12.0.0' });
    await loadConfig(root, {}, { plugin: true });
    await loadConfig(root, {}, { plugin: true });
    const lines = vi.mocked(console.warn).mock.calls.flat();
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(`@verbaly/compiler ${ownVersion()}, verbaly 0.1.0`);
    expect(lines[0]).toContain('run `pnpm update --latest verbaly`');
  });

  it('stays quiet in a build of one version, and for a command', async () => {
    await loadConfig(project({ verbaly: ownVersion() }), {}, { plugin: true });
    await loadConfig(project({ verbaly: '0.1.0' }));
    expect(console.warn).not.toHaveBeenCalled();
  });
});

describe('verbaly upgrade', () => {
  const BOTH = { verbaly: '0.104.0', '@verbaly/vite': '0.104.0' };

  // each one tried on a real project of its manager on 2026-12-31, except bun, from its docs
  it.each<[string, Record<string, unknown>, string]>([
    ['pnpm', { packageManager: 'pnpm@12.0.0' }, 'pnpm update --latest verbaly @verbaly/vite'],
    ['npm', {}, 'npm install verbaly@latest @verbaly/vite@latest'],
    ['yarn 1', { packageManager: 'yarn@1.22.22' }, 'yarn upgrade --latest verbaly @verbaly/vite'],
    ['yarn 4', { packageManager: 'yarn@4.9.0' }, 'yarn up verbaly @verbaly/vite'],
    [
      'yarn.lock alone',
      { files: { 'yarn.lock': '' } },
      'yarn upgrade --latest verbaly @verbaly/vite',
    ],
    [
      'yarn.lock with .yarnrc.yml',
      { files: { 'yarn.lock': '', '.yarnrc.yml': '' } },
      'yarn up verbaly @verbaly/vite',
    ],
    ['bun', { packageManager: 'bun@1.3.0' }, 'bun update --latest verbaly @verbaly/vite'],
  ])('moves all of them in one command with %s', (_, options, command) => {
    expect(upgradeCommand(project(BOTH, options))).toBe(command);
  });

  it('keeps an exact version exact with npm, which writes a range over it', () => {
    const ranges = { verbaly: '0.104.0', '@verbaly/vite': '0.104.0' };
    expect(upgradeCommand(project(BOTH, { ranges }))).toMatch(/^npm install --save-exact verbaly@/);
  });

  it('takes the development ones, and leaves every other package alone', () => {
    const root = project(BOTH, {
      ranges: { verbaly: '^0.104.0', vite: '^8.0.0', 'verbaly-ui': '1.0.0' },
      devDependencies: { '@verbaly/compiler': '^0.104.0' },
    });
    expect(upgradable(root)).toEqual({ names: ['verbaly', '@verbaly/compiler'], left: [] });
  });

  it('never hands a shell what is no package name', () => {
    const ranges = { verbaly: '^0.104.0', '@verbaly/x; echo no': '^1.0.0', '@verbaly/$(no)': '1' };
    expect(upgradeCommand(project({}, { ranges }))).toBe('npm install verbaly@latest');
  });

  it.each([
    'workspace:*',
    'file:../verbaly',
    'link:../verbaly',
    'verbaly-i18n/verbaly',
    'catalog:',
  ])('leaves one that comes from %s where it is', (range) => {
    const root = project(BOTH, { ranges: { verbaly: range, '@verbaly/vite': '^0.104.0' } });
    expect(upgradable(root)).toEqual({ names: ['@verbaly/vite'], left: ['verbaly'] });
  });

  it('moves a catalog of pnpm, which writes the version back where the range points', () => {
    const root = project(BOTH, {
      ranges: { verbaly: 'catalog:' },
      packageManager: 'pnpm@12.0.0',
    });
    expect(upgradable(root).names).toEqual(['verbaly']);
  });

  it('says what moved, from what is on disk before and after', async () => {
    const root = project(BOTH);
    const result = await upgrade({
      root,
      run: async () => {
        put(root, { verbaly: '0.107.0', '@verbaly/vite': '0.107.0' });
        return true;
      },
    });
    expect(result).toMatchObject({ ran: true, ok: true });
    expect(formatUpgrade(result)).toEqual([
      'verbaly 0.104.0 → 0.107.0',
      '@verbaly/vite 0.104.0 → 0.107.0',
    ]);
  });

  it('runs nothing under dry run', async () => {
    const run = vi.fn(async () => true);
    const result = await upgrade({ root: project(BOTH), dryRun: true, run });
    expect(run).not.toHaveBeenCalled();
    expect(result).toMatchObject({ ran: false, ok: true });
  });

  it('prints the command under --dry-run, with no config read', async () => {
    const root = project(BOTH, { files: { 'verbaly.config.mjs': 'throw new Error("read")' } });
    await runCli(['upgrade', '--dry-run', '--root', root]);
    expect(said('log')).toBe(
      '[verbaly] would run: npm install verbaly@latest @verbaly/vite@latest',
    );
    expect(process.exitCode).toBeUndefined();
  });

  it('fails where the project has no Verbaly package, and names the way in', async () => {
    await runCli(['upgrade', '--root', project({}, { ranges: { vite: '^8.0.0' } })]);
    expect(said('error')).toContain('npx @verbaly/compiler init');
    expect(process.exitCode).toBe(1);
  });

  it('fails when the package manager does, and keeps doctor for later', async () => {
    vi.mocked(runInProject).mockResolvedValueOnce(false);
    await runCli(['upgrade', '--root', project(BOTH)]);
    expect(said('error')).toContain('npm did not finish');
    expect(said('log')).not.toContain('upgraded');
    expect(process.exitCode).toBe(1);
  });

  it('says what moved and where to read about it', async () => {
    const root = project(BOTH);
    vi.mocked(runInProject).mockImplementationOnce(async () => {
      put(root, { verbaly: '0.107.0', '@verbaly/vite': '0.107.0' });
      return true;
    });
    await runCli(['upgrade', '--root', root]);
    expect(runInProject).toHaveBeenCalledWith(upgradeCommand(root), root);
    expect(said('log')).toContain('verbaly 0.104.0 → 0.107.0');
    expect(said('log')).toContain('https://verbaly.dev/changelog');
    // hoisted or with no compiler of its own, there is no doctor to start from here
    expect(said('log')).toContain('next: run npx verbaly doctor');
    expect(process.exitCode).toBeUndefined();
  });

  // pnpm holds a release back for a day, so nothing moving is not the newest there is
  it('says who decided that there was nothing to move', async () => {
    vi.mocked(runInProject).mockResolvedValueOnce(true);
    await runCli(['upgrade', '--root', project(BOTH, { packageManager: 'pnpm@12.0.0' })]);
    expect(said('log')).toContain('already at the newest version pnpm gives this project');
  });

  it('names what it leaves alone, and finishes well where that is all there is', async () => {
    await runCli(['upgrade', '--root', project(BOTH, { ranges: { verbaly: 'file:../verbaly' } })]);
    expect(said('warn')).toContain('left alone, since they do not come from a registry: verbaly');
    expect(runInProject).not.toHaveBeenCalled();
    expect(process.exitCode).toBeUndefined();
  });
});
