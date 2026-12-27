import fs, {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { loadState, saveState, STATE_FILE } from '../src/catalog/lock';
import { outdatedTranslations, unreadDrafts } from '../src/catalog/state';
import { loadCatalogs, type Catalog } from '../src/catalog/catalog';
import { resolveConfig, type ResolvedConfig } from '../src/config/config';
import { formatMoves } from '../src/gate/findings';
import { syncProject } from '../src/project/project';
import { stableKey } from '../src/util/key';

const rename = renameSync;
const TEXT = 'Welcome back';
const HASH = stableKey(TEXT);

function project(code: string, catalogs: Record<string, Catalog> = {}, review?: 'agent') {
  const root = mkdtempSync(join(tmpdir(), 'verbaly-moved-'));
  mkdirSync(join(root, 'locales'));
  mkdirSync(join(root, 'src'));
  const c = resolveConfig({ root, sourceLocale: 'en', locales: ['en', 'es', 'fr'], review });
  for (const locale of c.locales) write(c, locale, catalogs[locale] ?? {});
  writeCode(c, code);
  return c;
}

function writeCode(c: ResolvedConfig, code: string, file = 'app.ts') {
  writeFileSync(join(c.root, 'src', file), code);
}

function write(c: ResolvedConfig, locale: string, catalog: Catalog) {
  writeFileSync(join(c.dir, `${locale}.json`), JSON.stringify(catalog));
}

const read = (c: ResolvedConfig, locale: string) =>
  JSON.parse(readFileSync(join(c.dir, `${locale}.json`), 'utf8')) as Catalog;

describe('a translation follows its text to another key', () => {
  it('goes from a generated key to a readable one, in every language that has it', async () => {
    const c = project(`t.id('home.title')\`${TEXT}\``, {
      en: { [HASH]: TEXT },
      es: { [HASH]: 'Hola de nuevo' },
      fr: { [HASH]: '' },
    });
    const result = await syncProject(c);
    expect(read(c, 'es')['home.title']).toBe('Hola de nuevo');
    expect(read(c, 'fr')['home.title']).toBe('');
    expect({ ...result.moved }).toEqual({ es: [{ key: 'home.title', from: HASH }] });
    // copied and not moved: what leaves a catalog is for prune to say
    expect(read(c, 'es')[HASH]).toBe('Hola de nuevo');
  });

  it('goes from a readable key to a generated one, and from one name to another', async () => {
    const catalogs = { en: { 'home.title': TEXT }, es: { 'home.title': 'Hola de nuevo' } };
    const back = project(`t\`${TEXT}\``, catalogs);
    await syncProject(back);
    expect(read(back, 'es')[HASH]).toBe('Hola de nuevo');
    const renamed = project(`t.id('start.title')\`${TEXT}\``, catalogs);
    await syncProject(renamed);
    expect(read(renamed, 'es')['start.title']).toBe('Hola de nuevo');
  });

  it('arrives before prune takes the old key away', async () => {
    const c = project(`t.id('home.title')\`${TEXT}\``, {
      en: { [HASH]: TEXT },
      es: { [HASH]: 'Hola de nuevo' },
    });
    await syncProject(c, { prune: true });
    expect(read(c, 'es')).toEqual({ 'home.title': 'Hola de nuevo' });
  });

  it('waits while the old key is still in use, and arrives when it stops', async () => {
    const c = project(`t.id('new')\`${TEXT}\``, { en: { old: TEXT }, es: { old: 'Hola' } });
    writeCode(c, `t.id('old')\`${TEXT}\``, 'other.ts');
    await syncProject(c);
    expect(read(c, 'es').new).toBe('');
    // the same rename one file at a time, each save a scan of its own, as next dev and --watch do
    writeCode(c, `t.id('new')\`${TEXT}\``, 'other.ts');
    await syncProject(c, { dryRun: true });
    await syncProject(c);
    expect(read(c, 'es').new).toBe('Hola');
  });

  it('never brings back a translation somebody cleared to have it written again', async () => {
    const c = project(`t.id('new')\`${TEXT}\``, { en: { old: TEXT }, es: { old: 'Hola' } });
    await syncProject(c);
    write(c, 'es', { old: 'Hola', new: '' });
    await syncProject(c);
    await syncProject(c);
    expect(read(c, 'es').new).toBe('');
  });

  it('leaves it empty when the text changed, or when two old keys disagree', async () => {
    const edited = project(`t.id('new')\`${TEXT}!\``, { en: { old: TEXT }, es: { old: 'Hola' } });
    await syncProject(edited);
    expect(read(edited, 'es').new).toBe('');
    const two = project(`t.id('new')\`${TEXT}\``, {
      en: { a: TEXT, b: TEXT },
      es: { a: 'Hola', b: 'Bienvenido' },
      fr: { a: 'Salut', b: 'Salut' },
    });
    await syncProject(two);
    expect(read(two, 'es').new).toBe('');
    expect(read(two, 'fr').new).toBe('Salut');
  });

  it('keeps from prune the only words an empty key could take, and says which', async () => {
    const two = { en: { a: TEXT, b: TEXT }, es: { a: 'Hola', b: 'Bienvenido', dead: 'Adiós' } };
    const c = project(`t.id('new')\`${TEXT}\``, two);
    const result = await syncProject(c, { prune: true });
    expect(read(c, 'es')).toEqual({ a: 'Hola', b: 'Bienvenido', new: '' });
    expect({ ...result.kept }).toEqual({ es: [{ key: 'new', from: ['a', 'b'] }] });
    // the next run too, and once a person has written it they go
    await syncProject(c, { prune: true });
    expect(read(c, 'es').a).toBe('Hola');
    write(c, 'es', { a: 'Hola', b: 'Bienvenido', new: 'Hola' });
    await syncProject(c, { prune: true });
    expect(read(c, 'es')).toEqual({ new: 'Hola' });
  });

  it('never replaces a translation the new key already has', async () => {
    const c = project(`t.id('new')\`${TEXT}\``, {
      en: { old: TEXT, new: TEXT },
      es: { old: 'Hola', new: 'Ya traducido' },
    });
    expect({ ...(await syncProject(c)).moved }).toEqual({});
    expect(read(c, 'es').new).toBe('Ya traducido');
  });

  it('follows a key renamed in the source catalog, where the code only reads it', async () => {
    const c = project(`t('about.bio')`, { en: { 'about.bio': TEXT }, es: { 'about.bio': 'Hola' } });
    await syncProject(c);
    writeCode(c, `t('team.bio')`);
    write(c, 'en', { 'team.bio': TEXT });
    await syncProject(c);
    expect(read(c, 'es')['team.bio']).toBe('Hola');
  });

  it('gives no key another one its text when no code says which is in use', async () => {
    const c = project('', { en: { a: 'Save', b: 'Save' }, es: { a: 'Guardar' } });
    await syncProject(c);
    expect(read(c, 'es').b).toBe('');
  });

  it('moves nothing while a file cannot be read, since it may use the old key', async () => {
    const c = project(`t.id('new')\`${TEXT}\``, { en: { old: TEXT }, es: { old: 'Hola' } });
    writeCode(c, 'const = ', 'broken.ts');
    await syncProject(c);
    // not even the empty key, which would read later as one somebody cleared
    expect(read(c, 'es')).toEqual({ old: 'Hola' });
    writeCode(c, '', 'broken.ts');
    await syncProject(c);
    expect(read(c, 'es').new).toBe('Hola');
  });

  it('never moves words to a key the same prune takes away', async () => {
    const c = project('', { en: { 'about.bio': TEXT }, es: { 'about.bio': 'Hola' } });
    await syncProject(c);
    write(c, 'en', { 'team.bio': TEXT });
    const result = await syncProject(c, { prune: true });
    expect([{ ...result.moved }, { ...result.kept }]).toEqual([{}, {}]);
    expect(read(c, 'es')).toEqual({});
  });

  it('writes nothing on a dry run, and says what it would do', async () => {
    const c = project(`t.id('new')\`${TEXT}\``, { en: { old: TEXT }, es: { old: 'Hola' } });
    const result = await syncProject(c, { dryRun: true });
    expect({ ...result.moved }).toEqual({ es: [{ key: 'new', from: 'old' }] });
    expect(read(c, 'es')).toEqual({ old: 'Hola' });
  });
});

describe('what is known about a translation goes with it', () => {
  const catalogs = { en: { old: TEXT }, es: { old: 'Hola' }, fr: { old: 'Salut' } };

  it('stays a draft, and an approval of an agent stays its own', async () => {
    const c = project(`t.id('new')\`${TEXT}\``, catalogs, 'agent');
    saveState(c, {
      drafts: { es: ['old'], fr: ['old'] },
      fingerprints: {},
      approvedByAgent: { fr: { old: stableKey('Salut') } },
    });
    await syncProject(c, { prune: true });
    const { waiting, byAgent } = unreadDrafts(c, loadCatalogs(c), loadState(c));
    expect({ ...waiting }).toEqual({ es: ['new'] });
    expect({ ...byAgent }).toEqual({ fr: ['new'] });
  });

  it('stays outdated when it was written for an older text', async () => {
    const c = project(`t.id('new')\`${TEXT}\``, catalogs);
    const was = `${stableKey('Welcome')}.${stableKey('Hola')}`;
    saveState(c, { drafts: {}, fingerprints: { es: { old: was } } });
    await syncProject(c, { prune: true });
    const stale = outdatedTranslations(c, loadCatalogs(c), loadState(c).fingerprints);
    expect(stale).toEqual([{ locale: 'es', key: 'new' }]);
  });

  it('does not move at all when the lock cannot say whether it is a draft', async () => {
    const c = project(`t.id('new')\`${TEXT}\``, catalogs);
    writeFileSync(join(c.root, STATE_FILE), '{ "drafts": ');
    // a dry run promises only what the real one would do
    expect({ ...(await syncProject(c, { dryRun: true })).moved }).toEqual({});
    const result = await syncProject(c, { prune: true });
    expect({ ...result.moved }).toEqual({});
    // the way out is the lock, and not to translate it again
    expect(formatMoves(result).join()).toContain('verbaly.lock');
    expect(formatMoves(result).join()).not.toContain('fill');
    expect(result.stateProblem).toBeTruthy();
    expect(read(c, 'es')).toEqual({ old: 'Hola' });
    // and it goes once the lock reads again
    rmSync(join(c.root, STATE_FILE));
    await syncProject(c);
    expect(read(c, 'es').new).toBe('Hola');
  });

  it('does not move at all when the lock cannot be written, which would lose the mark', async () => {
    const c = project(`t.id('new')\`${TEXT}\``, catalogs);
    saveState(c, { drafts: { es: ['old'] }, fingerprints: {} });
    const lock = join(c.root, STATE_FILE);
    const refused = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === lock) throw new Error('[verbaly] no write');
      return rename(from, to);
    });
    syncBuiltinESMExports();
    onTestFinished(() => {
      refused.mockRestore();
      syncBuiltinESMExports();
    });
    const result = await syncProject(c, { prune: true });
    expect(result.stateProblem).toContain('could not save');
    expect(read(c, 'es')).toEqual({ old: 'Hola' });
  });
});
