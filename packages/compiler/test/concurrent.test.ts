import fs, { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { catalogPath, loadCatalogs, writeCatalog } from '../src/catalog/catalog';
import { loadState, saveState, STATE_FILE } from '../src/catalog/lock';
import { updateState } from '../src/catalog/state';
import { resolveConfig } from '../src/config/config';
import { syncProject } from '../src/project/project';
import { stableKey } from '../src/util/key';

// Two processes on one project: the MCP saving drafts while the dev server or extract syncs.

const HELLO = stableKey('Hello');
const BYE = stableKey('Bye');
const NEW = stableKey('New');

function project(code: string) {
  const root = mkdtempSync(join(tmpdir(), 'verbaly-concurrent-'));
  mkdirSync(join(root, 'src'), { recursive: true });
  mkdirSync(join(root, 'locales'), { recursive: true });
  writeFileSync(join(root, 'src', 'a.ts'), code);
  return resolveConfig({
    root,
    sourceLocale: 'en',
    locales: ['en', 'es'],
    include: ['src/**/*.ts'],
  });
}

type Config = ReturnType<typeof project>;

const read = (path: string) => JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
const lockPath = (c: Config) => join(c.root, STATE_FILE);
const leftovers = (c: Config) =>
  [...readdirSync(c.root), ...readdirSync(c.dir)].filter((name) => name.endsWith('.tmp'));

function errno(code: string): NodeJS.ErrnoException {
  return Object.assign(new Error(`${code}: resource busy or locked`), { code });
}

afterEach(() => {
  vi.restoreAllMocks();
  syncBuiltinESMExports();
});

describe('a catalog or the lock is never seen half written', () => {
  // Proved able to fail on 0.86.2: writeFileSync truncated the file, then wrote it.
  it('writes both by replacing the file, never by opening it for writing', () => {
    const c = project('');
    const writes = vi.spyOn(fs, 'writeFileSync');
    const renames = vi.spyOn(fs, 'renameSync');
    syncBuiltinESMExports();
    writeCatalog(c, 'es', { [HELLO]: 'Hola' });
    saveState(c, { drafts: { es: [HELLO] }, fingerprints: {} });
    const written = writes.mock.calls.map(([path]) => String(path));
    expect(written).not.toContain(catalogPath(c, 'es'));
    expect(written).not.toContain(lockPath(c));
    expect(renames.mock.calls.map(([, to]) => String(to))).toEqual([
      catalogPath(c, 'es'),
      lockPath(c),
    ]);
    expect(read(catalogPath(c, 'es'))).toEqual({ [HELLO]: 'Hola' });
    expect(loadState(c).drafts).toEqual({ es: [HELLO] });
    expect(leftovers(c)).toEqual([]);
  });

  // a rename refused while another program holds the file open: an editor, an antivirus
  it('tries again when the rename is refused for a moment', () => {
    const c = project('');
    const rename = fs.renameSync;
    const renames = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
      throw errno('EBUSY');
    });
    renames.mockImplementation(rename);
    syncBuiltinESMExports();
    writeCatalog(c, 'es', { [HELLO]: 'Hola' });
    expect(renames).toHaveBeenCalledTimes(2);
    expect(read(catalogPath(c, 'es'))).toEqual({ [HELLO]: 'Hola' });
    expect(leftovers(c)).toEqual([]);
  });

  it('stops with the path when the rename keeps failing, and leaves the file as it was', () => {
    const c = project('');
    writeFileSync(catalogPath(c, 'es'), JSON.stringify({ [HELLO]: 'Hola' }, null, 2) + '\n');
    const renames = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw errno('EBUSY');
    });
    syncBuiltinESMExports();
    expect(() => writeCatalog(c, 'es', { [HELLO]: 'Buenas' })).toThrow(
      `could not save ${catalogPath(c, 'es')}: it is read-only or another program keeps it open (EBUSY)`,
    );
    expect(renames.mock.calls.length).toBeGreaterThan(1);
    expect(read(catalogPath(c, 'es'))).toEqual({ [HELLO]: 'Hola' });
    expect(leftovers(c)).toEqual([]);
  });

  it.skipIf(process.platform === 'win32')('keeps the permissions the file had', () => {
    const c = project('');
    writeFileSync(catalogPath(c, 'es'), '{}\n');
    fs.chmodSync(catalogPath(c, 'es'), 0o640);
    writeCatalog(c, 'es', { [HELLO]: 'Hola' });
    expect(fs.statSync(catalogPath(c, 'es')).mode & 0o777).toBe(0o640);
  });

  // Windows says EPERM for a file held open; elsewhere it is a permission, and waiting won't help
  it(`reads EPERM as ${process.platform === 'win32' ? 'a busy file' : 'no permission'} here`, () => {
    const c = project('');
    const renames = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw errno('EPERM');
    });
    syncBuiltinESMExports();
    expect(() => writeCatalog(c, 'es', { [HELLO]: 'Hola' })).toThrow(catalogPath(c, 'es'));
    expect(renames).toHaveBeenCalledTimes(process.platform === 'win32' ? 5 : 1);
  });

  it('says what the disk answered, once, when the file is not merely busy', () => {
    const c = project('');
    const renames = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw errno('EROFS');
    });
    syncBuiltinESMExports();
    expect(() => saveState(c, { drafts: { es: [HELLO] }, fingerprints: {} })).toThrow(
      `could not save ${lockPath(c)}: EROFS`,
    );
    expect(renames).toHaveBeenCalledTimes(1);
    expect(leftovers(c)).toEqual([]);
  });
});

describe('a sync that read the catalogs before another process wrote them', () => {
  // Proved able to fail on 0.86.2: the sync wrote back the copy it read, with '' for the draft.
  it.each(['all', 'changed'] as const)(
    'keeps the translation and its draft mark that landed meanwhile (write: %s)',
    async (write) => {
      const c = project('t`Hello`; t`Bye`;');
      await syncProject(c);
      const stale = loadCatalogs(c);
      // the other process: a draft for Hello, in the catalog and in the lock, as writeDrafts does
      writeCatalog(c, 'es', { [HELLO]: 'Hola', [BYE]: '' });
      saveState(c, { drafts: { es: [HELLO] }, fingerprints: {} });
      writeFileSync(join(c.root, 'src', 'a.ts'), 't`Hello`; t`Bye`; t`New`;');

      await syncProject(c, { catalogs: stale, write });

      expect(read(catalogPath(c, 'es'))).toEqual({ [HELLO]: 'Hola', [BYE]: '', [NEW]: '' });
      expect(read(catalogPath(c, 'en'))).toEqual({ [HELLO]: 'Hello', [BYE]: 'Bye', [NEW]: 'New' });
      expect(loadState(c).drafts).toEqual({ es: [HELLO] });
    },
  );

  // Proved able to fail on 0.86.2: the key was new to the copy it read, so it wrote it as ''.
  it("never covers with '' a translation of a new key that landed meanwhile", async () => {
    const c = project('t`Hello`;');
    await syncProject(c);
    const stale = loadCatalogs(c);
    writeFileSync(join(c.root, 'src', 'a.ts'), 't`Hello`; t`New`;');
    // the other process saw New first: its extract, then a translation of it
    writeCatalog(c, 'en', { [HELLO]: 'Hello', [NEW]: 'New' });
    writeCatalog(c, 'es', { [HELLO]: '', [NEW]: 'Nuevo' });

    await syncProject(c, { catalogs: stale });

    expect(read(catalogPath(c, 'es'))).toEqual({ [HELLO]: '', [NEW]: 'Nuevo' });
  });

  it('counts the messages the source holds once it has read it again', async () => {
    const c = project('t`Hello`;');
    await syncProject(c);
    const stale = loadCatalogs(c);
    // another extract, from code this one has not seen yet, added a text to the source
    writeCatalog(c, 'en', { [HELLO]: 'Hello', [BYE]: 'Bye' });

    const result = await syncProject(c, { catalogs: stale });

    expect(result.messages).toBe(2);
    expect(read(catalogPath(c, 'en'))).toEqual({ [HELLO]: 'Hello', [BYE]: 'Bye' });
  });

  it('still takes away what it pruned and writes the source text the code changed', async () => {
    const c = project('t.id("greet")`Hello`; t`Bye`;');
    await syncProject(c);
    const stale = loadCatalogs(c);
    writeCatalog(c, 'es', { greet: 'Hola', [BYE]: 'Adiós' });
    writeFileSync(join(c.root, 'src', 'a.ts'), 't.id("greet")`Hello there`;');

    const result = await syncProject(c, { catalogs: stale, prune: true });

    expect(read(catalogPath(c, 'en'))).toEqual({ greet: 'Hello there' });
    expect(read(catalogPath(c, 'es'))).toEqual({ greet: 'Hola' });
    // what the caller is handed back is what the disk holds now
    expect(result.catalogs.es).toEqual({ greet: 'Hola' });
  });
});

describe('a lock saved by another process between the read and the write', () => {
  function withLock(c: Config, drafts: string[]) {
    writeFileSync(catalogPath(c, 'en'), JSON.stringify({ [HELLO]: 'Hello', [BYE]: 'Bye' }));
    writeFileSync(catalogPath(c, 'es'), JSON.stringify({ [HELLO]: 'Hola', [BYE]: 'Adiós' }));
    saveState(c, { drafts: { es: drafts }, fingerprints: {} });
  }

  // the state is refreshed between the read and the save, and that is where the other one lands
  function meanwhile(c: Config, drafts: string[], more: Record<string, unknown> = {}) {
    const exists = fs.existsSync;
    let landed = false;
    vi.spyOn(fs, 'existsSync').mockImplementation((path) => {
      if (!landed && String(path) === catalogPath(c, 'es')) {
        landed = true;
        writeFileSync(lockPath(c), JSON.stringify({ version: 1, drafts: { es: drafts }, ...more }));
      }
      return exists(path);
    });
    syncBuiltinESMExports();
  }

  // Proved able to fail on 0.86.2: the save wrote the lock it had read, without Bye's mark.
  it('keeps a draft mark it never read', () => {
    const c = project('');
    withLock(c, [HELLO]);
    meanwhile(c, [BYE, HELLO]);
    updateState(c, loadCatalogs(c));
    expect(loadState(c).drafts.es?.sort()).toEqual([BYE, HELLO].sort());
  });

  it('leaves approved a draft the other process approved', () => {
    const c = project('');
    withLock(c, [BYE, HELLO]);
    meanwhile(c, [BYE]);
    updateState(c, loadCatalogs(c));
    expect(loadState(c).drafts.es).toEqual([BYE]);
  });

  // an agent approves over MCP while the dev server extracts: its approval is not written over
  it('keeps what an agent approved in the other process', () => {
    const c = project('');
    withLock(c, [BYE, HELLO]);
    const approvedByAgent = { es: { [HELLO]: stableKey('Hola') } };
    meanwhile(c, [BYE, HELLO], { approvedByAgent });
    updateState(c, loadCatalogs(c));
    expect(loadState(c).approvedByAgent).toEqual(approvedByAgent);
  });
});
