import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadState, recordTranslations, resolveConfig } from '@verbaly/compiler';
import type { ResolvedConfig } from '@verbaly/compiler';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { changesSinceCommit, restoreFromCommit } from '../../src/git/changes';
import { keyCommit } from '../../src/git/history';

let top: string;
let cfg: ResolvedConfig;

// a hook that runs this suite exports GIT_DIR, and a commit here would land in the real repository
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
);
// nothing of the machine's own config decides what a commit here does
const OURS = [
  'user.name=A',
  'user.email=a@example.com',
  'core.autocrlf=false',
  'commit.gpgsign=false',
];
const git = (...args: string[]) =>
  execFileSync('git', [...OURS.flatMap((setting) => ['-c', setting]), ...args], {
    cwd: top,
    env,
    stdio: 'pipe',
  });
const path = (locale: string) => join(cfg.dir, `${locale}.json`);
const put = (locale: string, catalog: Record<string, unknown>) =>
  writeFileSync(path(locale), JSON.stringify(catalog, null, 2) + '\n');
const read = (locale: string) => JSON.parse(readFileSync(path(locale), 'utf8'));
const save = () => {
  git('add', '-A');
  git('commit', '-q', '-m', 'catalogs', '--no-verify');
};

// the project is one folder of its repository, the shape a monorepo has
beforeEach(() => {
  top = mkdtempSync(join(tmpdir(), 'verbaly-studio-changes-'));
  const root = join(top, 'apps', 'web');
  mkdirSync(join(root, 'locales'), { recursive: true });
  cfg = resolveConfig({ root, locales: ['en', 'es'], include: [] });
  put('en', { hello: 'Hello', bye: 'Bye' });
  put('es', { hello: 'Hola', bye: 'Adiós' });
  git('init', '-q');
});

afterEach(() => rmSync(top, { recursive: true, force: true }));

describe('what changed since the last commit', () => {
  it('is nothing right after one', async () => {
    save();
    expect(await changesSinceCommit(cfg)).toEqual({ git: true, changes: [], files: [] });
  });

  it('names each text with what it said and what it says, and the files to add', async () => {
    recordTranslations(cfg, { bye: 'Bye' }, [
      { locale: 'es', entries: [{ key: 'bye', text: 'Adiós' }], draft: false },
    ]);
    save();
    put('es', { hello: 'Buenas', bye: 'Adiós' });
    recordTranslations(cfg, { hello: 'Hello' }, [
      { locale: 'es', entries: [{ key: 'hello', text: 'Buenas' }], draft: true },
    ]);
    expect(await changesSinceCommit(cfg)).toEqual({
      git: true,
      changes: [{ locale: 'es', key: 'hello', before: 'Hola', now: 'Buenas' }],
      files: ['locales/es.json', 'verbaly.lock'],
    });
  });

  // Proved able to fail by comparing lines: adding a key rewrites the comma of the one before it.
  it('leaves a text alone when only its neighbour or its shape moved', async () => {
    save();
    put('es', { bye: 'Adiós', hello: 'Hola', extra: '' });
    expect((await changesSinceCommit(cfg)).changes).toEqual([]);
  });

  it('shows a new text of the source, and one that went away', async () => {
    save();
    put('en', { hello: 'Hello', more: 'More' });
    expect((await changesSinceCommit(cfg)).changes).toEqual([
      { locale: 'en', key: 'more', before: '', now: 'More' },
      { locale: 'en', key: 'bye', before: 'Bye', now: '' },
    ]);
  });

  it('counts every text as new before the first commit', async () => {
    const { git: repo, changes, files } = await changesSinceCommit(cfg);
    expect(repo).toBe(true);
    expect(changes).toHaveLength(4);
    expect(files).toEqual(['locales/en.json', 'locales/es.json']);
  });

  it('skips a catalog nobody can read, and still names its file', async () => {
    save();
    writeFileSync(path('es'), '{ "hello": ');
    put('en', { hello: 'Hi', bye: 'Bye' });
    const { changes, files } = await changesSinceCommit(cfg);
    expect(changes).toEqual([{ locale: 'en', key: 'hello', before: 'Hello', now: 'Hi' }]);
    expect(files).toEqual(['locales/en.json', 'locales/es.json']);
  });

  it('does not call a checkout with other line endings a change', async () => {
    save();
    writeFileSync(path('es'), readFileSync(path('es'), 'utf8').replaceAll('\n', '\r\n'));
    expect((await changesSinceCommit(cfg)).files).toEqual([]);
  });

  // The bug: no header matched, every text read as new and putting one back emptied it.
  it('reads a repository that names its objects with sha256', async () => {
    rmSync(join(top, '.git'), { recursive: true, force: true });
    git('init', '-q', '--object-format=sha256');
    save();
    put('es', { hello: 'Buenas', bye: 'Adiós' });
    expect((await changesSinceCommit(cfg)).changes).toEqual([
      { locale: 'es', key: 'hello', before: 'Hola', now: 'Buenas' },
    ]);
    expect(await restoreFromCommit(cfg, 'es', 'hello', 'Buenas')).toMatchObject({ text: 'Hola' });
  });

  it('says there is no git instead of an empty list that looks like good news', async () => {
    expect(await changesSinceCommit(cfg)).toMatchObject({ git: true });
    rmSync(join(top, '.git'), { recursive: true, force: true });
    expect(await changesSinceCommit(cfg)).toEqual({ git: false, changes: [], files: [] });
  });
});

describe('putting a text back as the last commit had it', () => {
  it('brings its draft mark and its stamp with it, and undoes to what there was', async () => {
    recordTranslations(cfg, { hello: 'Hello' }, [
      { locale: 'es', entries: [{ key: 'hello', text: 'Hola' }], draft: true },
    ]);
    save();
    const committed = loadState(cfg);
    put('es', { hello: 'Buenas', bye: 'Adiós' });
    recordTranslations(cfg, { hello: 'Hello' }, [
      { locale: 'es', entries: [{ key: 'hello', text: 'Buenas' }], draft: false },
    ]);

    const back = await restoreFromCommit(cfg, 'es', 'hello', 'Buenas');
    expect(back).toMatchObject({ text: 'Hola', draft: true, undo: { text: 'Buenas' } });
    expect(read('es').hello).toBe('Hola');
    expect(loadState(cfg)).toEqual(committed);
    expect((await changesSinceCommit(cfg)).changes).toEqual([]);
  });

  it('leaves it missing when the commit did not have it', async () => {
    put('es', { hello: 'Hola' });
    save();
    put('es', { hello: 'Hola', bye: 'Adiós' });
    expect(await restoreFromCommit(cfg, 'es', 'bye', 'Adiós')).toMatchObject({ text: '' });
    expect(read('es').bye).toBe('');
  });

  it('asks when the text is not the one that was on screen', async () => {
    save();
    put('es', { hello: 'Buenas', bye: 'Adiós' });
    const back = restoreFromCommit(cfg, 'es', 'hello', 'Ey');
    await expect(back).rejects.toMatchObject({ status: 409, more: { now: 'Buenas' } });
  });
});

describe('the commit that changed a key', () => {
  // The bug: `sha:locales/es.json` starts at the top of the repository, where this file is not.
  it('is found when the project is a folder of its repository', async () => {
    save();
    expect(await keyCommit(cfg, 'hello')).toMatchObject({ commit: { subject: 'catalogs' } });
  });
});
