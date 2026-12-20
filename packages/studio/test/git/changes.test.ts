import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadState, recordTranslations, resolveConfig } from '@verbaly/compiler';
import type { ResolvedConfig } from '@verbaly/compiler';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { changesSince, filesAtStart, restoreText, type Start } from '../../src/git/changes';
import { keyCommit } from '../../src/git/history';

let top: string;
let cfg: ResolvedConfig;
// the files as Studio found them, what a project with no commit is compared with
let start: Start;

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
  start = filesAtStart(cfg);
});

afterEach(() => rmSync(top, { recursive: true, force: true }));

describe('what changed since the last commit', () => {
  it('is nothing right after one', async () => {
    save();
    expect(await changesSince(cfg, start)).toEqual({
      git: true,
      since: 'commit',
      changes: [],
      files: [],
    });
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
    expect(await changesSince(cfg, start)).toEqual({
      git: true,
      since: 'commit',
      changes: [{ locale: 'es', key: 'hello', before: 'Hola', now: 'Buenas' }],
      files: ['locales/es.json', 'verbaly.lock'],
    });
  });

  // Proved able to fail by comparing lines: adding a key rewrites the comma of the one before it.
  it('leaves a text alone when only its neighbour or its shape moved', async () => {
    save();
    put('es', { bye: 'Adiós', hello: 'Hola', extra: '' });
    expect((await changesSince(cfg, start)).changes).toEqual([]);
  });

  it('shows a new text of the source, and one that went away', async () => {
    save();
    put('en', { hello: 'Hello', more: 'More' });
    expect((await changesSince(cfg, start)).changes).toEqual([
      { locale: 'en', key: 'more', before: '', now: 'More' },
      { locale: 'en', key: 'bye', before: 'Bye', now: '' },
    ]);
  });

  it('leaves a catalog the commit held broken out, with no text that looks new', async () => {
    writeFileSync(path('es'), '{ "hello": ');
    save();
    put('es', { hello: 'Hola', bye: 'Adiós' });
    const { changes, files } = await changesSince(cfg, start);
    expect(changes).toEqual([]);
    expect(files).toEqual(['locales/es.json']);
    const back = restoreText(cfg, start, 'es', 'hello', 'Hola');
    await expect(back).rejects.toMatchObject({ status: 400 });
    expect(read('es').hello).toBe('Hola');
  });

  it('skips a catalog nobody can read, and still names its file', async () => {
    save();
    writeFileSync(path('es'), '{ "hello": ');
    put('en', { hello: 'Hi', bye: 'Bye' });
    const { changes, files } = await changesSince(cfg, start);
    expect(changes).toEqual([{ locale: 'en', key: 'hello', before: 'Hello', now: 'Hi' }]);
    expect(files).toEqual(['locales/en.json', 'locales/es.json']);
  });

  it('does not call a checkout with other line endings a change', async () => {
    save();
    writeFileSync(path('es'), readFileSync(path('es'), 'utf8').replaceAll('\n', '\r\n'));
    expect((await changesSince(cfg, start)).files).toEqual([]);
  });

  // The bug: no header matched, every text read as new and putting one back emptied it.
  it('reads a repository that names its objects with sha256', async () => {
    rmSync(join(top, '.git'), { recursive: true, force: true });
    git('init', '-q', '--object-format=sha256');
    save();
    put('es', { hello: 'Buenas', bye: 'Adiós' });
    expect((await changesSince(cfg, start)).changes).toEqual([
      { locale: 'es', key: 'hello', before: 'Hola', now: 'Buenas' },
    ]);
    expect(await restoreText(cfg, start, 'es', 'hello', 'Buenas')).toMatchObject({ text: 'Hola' });
  });
});

describe('a project with no commit', () => {
  const noGit = () => rmSync(join(top, '.git'), { recursive: true, force: true });

  // The bug: every text was new, and putting one back emptied a translation the file had.
  it('is compared with the texts it had when Studio started', async () => {
    expect(await changesSince(cfg, start)).toEqual({
      git: true,
      since: 'start',
      changes: [],
      files: ['locales/en.json', 'locales/es.json'],
    });
    put('es', { hello: 'Buenas', bye: 'Adiós' });
    expect((await changesSince(cfg, start)).changes).toEqual([
      { locale: 'es', key: 'hello', before: 'Hola', now: 'Buenas' },
    ]);
    expect(await restoreText(cfg, start, 'es', 'hello', 'Buenas')).toMatchObject({ text: 'Hola' });
    expect(read('es').hello).toBe('Hola');
  });

  it('works the same with no git at all, and has no file to commit', async () => {
    noGit();
    put('es', { hello: 'Buenas', bye: 'Adiós' });
    expect(await changesSince(cfg, start)).toEqual({
      git: false,
      since: 'start',
      changes: [{ locale: 'es', key: 'hello', before: 'Hola', now: 'Buenas' }],
      files: [],
    });
    expect(await restoreText(cfg, start, 'es', 'hello')).toMatchObject({ text: 'Hola' });
  });

  it('puts back the draft mark and the stamp the text had then', async () => {
    recordTranslations(cfg, { hello: 'Hello' }, [
      { locale: 'es', entries: [{ key: 'hello', text: 'Hola' }], draft: true },
    ]);
    const then = loadState(cfg);
    start = filesAtStart(cfg);
    put('es', { hello: 'Buenas', bye: 'Adiós' });
    recordTranslations(cfg, { hello: 'Hello' }, [
      { locale: 'es', entries: [{ key: 'hello', text: 'Buenas' }], draft: false },
    ]);
    expect(await restoreText(cfg, start, 'es', 'hello')).toMatchObject({
      text: 'Hola',
      draft: true,
    });
    expect(loadState(cfg)).toEqual(then);
  });

  it('is compared with its commit from the first one on', async () => {
    put('es', { hello: 'Buenas', bye: 'Adiós' });
    save();
    expect(await changesSince(cfg, start)).toMatchObject({ since: 'commit', changes: [] });
  });

  it('says a key was never committed, and not that there is no git', async () => {
    expect(await keyCommit(cfg, 'hello')).toEqual({
      key: 'hello',
      commit: null,
      reason: 'uncommitted',
    });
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

    const back = await restoreText(cfg, start, 'es', 'hello', 'Buenas');
    expect(back).toMatchObject({ text: 'Hola', draft: true, undo: { text: 'Buenas' } });
    expect(read('es').hello).toBe('Hola');
    expect(loadState(cfg)).toEqual(committed);
    expect((await changesSince(cfg, start)).changes).toEqual([]);
  });

  it('leaves it missing when the commit did not have it', async () => {
    put('es', { hello: 'Hola' });
    save();
    put('es', { hello: 'Hola', bye: 'Adiós' });
    expect(await restoreText(cfg, start, 'es', 'bye', 'Adiós')).toMatchObject({ text: '' });
    expect(read('es').bye).toBe('');
  });

  it('asks when the text is not the one that was on screen', async () => {
    save();
    put('es', { hello: 'Buenas', bye: 'Adiós' });
    const back = restoreText(cfg, start, 'es', 'hello', 'Ey');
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
