import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  approveAsAgent,
  loadConfig,
  loadState,
  MessageRegistry,
  recordTranslations,
  writeDrafts,
} from '@verbaly/compiler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startStudio, type StudioServer } from '../../src/server/server';
import { serverApi, type StudioApi } from '../../src/ui/data/api';
import { Studio } from '../../src/ui/data/studio.svelte';
import { EDIT } from '../../src/ui/logic/words';

// The panel's store on the real server over a real project: the two halves agree or this fails.
let root: string;
let server: StudioServer;
let api: StudioApi;
let studio: Studio;

const EN = { 'nav.home': 'Home', 'pay.old': 'Cancel up to 24 hours before', 'pay.hi': 'Hi {name}' };
const ES = { 'nav.home': 'Inicio', 'pay.old': 'Cancela hasta 48 horas antes', 'pay.hi': '' };
const put = (locale: string, catalog: Record<string, string>) =>
  writeFileSync(join(root, 'locales', `${locale}.json`), JSON.stringify(catalog, null, 2) + '\n');
const es = () => JSON.parse(readFileSync(join(root, 'locales', 'es.json'), 'utf8'));
const config = (locales: string[], more = {}) =>
  writeFileSync(
    join(root, 'verbaly.config.json'),
    JSON.stringify({ locales, include: [], ...more }),
  );
const lock = () => readFileSync(join(root, 'verbaly.lock'), 'utf8');

// nothing of the machine's git, and no GIT_DIR of a hook that runs this suite
const env = Object.fromEntries(
  Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')),
);
const OURS = [
  'user.name=A',
  'user.email=a@example.com',
  'core.autocrlf=false',
  'commit.gpgsign=false',
];
const git = (...args: string[]) =>
  execFileSync('git', [...OURS.flatMap((setting) => ['-c', setting]), ...args], { cwd: root, env });

const realFetch = globalThis.fetch;
// git answers in its own time on a busy machine: one that never does is what fails here
const soon = (check: () => void) => vi.waitFor(check, { timeout: 15_000 });

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'verbaly-studio-together-'));
  mkdirSync(join(root, 'locales'));
  config(['en', 'es']);
  put('en', EN);
  put('es', ES);
  const cfg = await loadConfig(root);
  recordTranslations(cfg, { ...EN, 'pay.old': 'Cancel up to 48 hours before' }, [
    { locale: 'es', entries: [{ key: 'nav.home', text: 'Inicio' }], draft: true },
    { locale: 'es', entries: [{ key: 'pay.old', text: ES['pay.old'] }], draft: false },
  ]);
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'catalogs', '--no-verify');

  server = await startStudio(cfg, { port: 0, reload: () => loadConfig(root) });
  // the page asks with paths of its own origin, which here is the port the server got
  const origin = `http://127.0.0.1:${server.port}`;
  vi.stubGlobal('fetch', (path: string, init?: RequestInit) => realFetch(origin + path, init));
  api = serverApi(server.token);
  studio = new Studio(api, (await api.state()).value!);
  await studio.start();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await server.close();
  rmSync(root, { recursive: true, force: true });
});

const kinds = () => studio.language('es')!.items.map((item) => `${item.row.key} ${item.kind}`);
const changed = () => studio.changes?.changes.map((change) => `${change.key} ${change.now}`);

describe('the panel on the real server', () => {
  it('reads the project as it is, with nothing changed since the commit', () => {
    expect(kinds()).toEqual(['nav.home unread', 'pay.old outdated', 'pay.hi missing']);
    expect(studio.changes).toEqual({
      git: true,
      since: 'commit',
      changes: [],
      files: [],
    });
    expect(studio.commits?.map((commit) => commit.subject)).toEqual(['catalogs']);
    expect(studio.setup.length).toBeGreaterThan(0);
  });

  it('saves, shows it as a change, and takes it back with who wrote it', async () => {
    expect(await studio.save('es', 'nav.home', 'Portada', 'Inicio')).toBeNull();
    await soon(() => expect(changed()).toEqual(['nav.home Portada']));
    expect(studio.changes?.files).toEqual(['locales/es.json', 'verbaly.lock']);
    await studio.undo();
    expect(es()['nav.home']).toBe('Inicio');
    await soon(() => expect(kinds()[0]).toBe('nav.home unread'));
    await soon(() => expect(changed()).toEqual([]));
  });

  it('refuses what the gate refuses, with the same sentence the editor shows', async () => {
    expect(await studio.save('es', 'pay.hi', 'Hola', '')).toBe(
      'the translation lost {name}, so the value never reaches the text',
    );
    expect(es()['pay.hi']).toBe('');
  });

  it('settles a text a machine wrote and one of an older text in one go, and undoes a keep', async () => {
    const cfg = await loadConfig(root);
    expect((await studio.approve('es', ['nav.home', 'pay.old'])).sort()).toEqual([
      'nav.home',
      'pay.old',
    ]);
    expect(loadState(cfg).drafts.es).toBeUndefined();
    await soon(() => expect(kinds().slice(0, 2)).toEqual(['nav.home ready', 'pay.old ready']));
  });

  it('keeps one for the text of today, and goes back', async () => {
    await studio.keep('es', 'pay.old');
    expect(kinds()[1]).toBe('pay.old ready');
    await studio.undo();
    await soon(() => expect(kinds()[1]).toBe('pay.old outdated'));
  });

  it('hears an agent, loses no text to it, and puts its text back as the commit had it', async () => {
    const cfg = await loadConfig(root);
    const entries = [{ key: 'nav.home', text: 'Pantalla de inicio' }];
    writeDrafts(cfg, 'es', entries, { overwrite: true });
    expect(await studio.save('es', 'nav.home', 'Portada', 'Inicio')).toBe('clash');
    expect(es()['nav.home']).toBe('Pantalla de inicio');

    await studio.pulse();
    await soon(() => expect(changed()).toEqual(['nav.home Pantalla de inicio']));
    await studio.putBack(studio.changes!.changes[0]!);
    expect(es()['nav.home']).toBe('Inicio');
    await soon(() => expect(changed()).toEqual([]));
  });

  // Proved able to fail by leaving the approval out of what undo hands back: it was unread again.
  it('shows what an agent approved apart, and undoing your reading gives it back exactly', async () => {
    config(['en', 'es'], { review: 'agent' });
    const cfg = await loadConfig(root);
    approveAsAgent(cfg, 'es', [{ key: 'nav.home' }], new MessageRegistry());
    const before = lock();
    await studio.pulse();
    expect(kinds()).toEqual(['nav.home agent', 'pay.old outdated', 'pay.hi missing']);
    expect(studio.language('es')!.counts).toMatchObject({ todo: 2, agent: 1 });
    expect(studio.panel.review).toBe('agent');

    expect(await studio.save('es', 'nav.home', 'Portada', 'Inicio')).toBeNull();
    expect(loadState(cfg).approvedByAgent).toBeUndefined();
    await studio.undo();
    expect(lock()).toBe(before);

    // and without the line the same text waits for you again
    config(['en', 'es']);
    await studio.pulse();
    await soon(() => expect(kinds()[0]).toBe('nav.home unread'));
  });

  // Proved able to fail by undoing the first language only: the second stayed marked as read.
  it('marks as read what has nothing odd in every language at once, and gives it all back', async () => {
    put('it', {});
    config(['en', 'es', 'it']);
    writeDrafts(await loadConfig(root), 'it', [{ key: 'nav.home', text: 'Inizio' }], {});
    const before = lock();
    await studio.pulse();
    expect(studio.unreadCount).toBe(2);
    await studio.approveUnread();
    expect(studio.toast?.text).toBe('2 marked as read');
    expect(loadState(await loadConfig(root)).drafts).toEqual({});
    await studio.undo();
    expect(lock()).toBe(before);
    await soon(() => expect(studio.unreadCount).toBe(2));
  });

  // an agent wrote "6 days" for 60 in the second language while the first was being saved
  it('never marks as read a text that came after the press', async () => {
    put('it', {});
    config(['en', 'es', 'it']);
    const cfg = await loadConfig(root);
    writeDrafts(cfg, 'it', [{ key: 'nav.home', text: 'Inizio' }], {});
    await studio.pulse();
    const real = api.approve;
    api.approve = async (locale, texts) => {
      const answer = await real(locale, texts);
      if (locale === 'es') {
        writeDrafts(cfg, 'it', [{ key: 'nav.home', text: 'Inizio 6' }], { overwrite: true });
        await studio.refresh();
        expect(studio.cell('it', 'nav.home')!.text).toBe('Inizio 6');
      }
      return answer;
    };
    await studio.approveUnread();
    expect(loadState(cfg).drafts).toEqual({ it: ['nav.home'] });
    expect(studio.toast).toMatchObject({ text: EDIT.moved, bad: true });
  });

  // the list shows one area and its button says how many: the rest of the language is not in it
  it('marks as read the area on screen, and nothing else of the language', async () => {
    const cfg = await loadConfig(root);
    writeDrafts(cfg, 'es', [{ key: 'pay.hi', text: 'Hola, {name}' }], {});
    await studio.pulse();
    expect(studio.unreadCount).toBe(2);
    await studio.approveUnread('es', 'pay');
    expect(studio.toast?.text).toBe('1 marked as read');
    expect(loadState(cfg).drafts.es).toEqual(['nav.home']);
  });

  it('finds a language somebody adds to the config, without a restart', async () => {
    put('it', {});
    config(['en', 'es', 'it']);
    await studio.pulse();
    expect(studio.panel.targets).toEqual(['es', 'it']);
  });

  // the code says something else and nobody has run extract: what ships is the code's text
  async function codeSays(text: string): Promise<void> {
    mkdirSync(join(root, 'src'), { recursive: true });
    writeFileSync(join(root, 'src', 'a.ts'), `export const a = t.id('nav.home')\`${text}\`;\n`);
    config(['en', 'es'], { include: ['src/**/*.ts'] });
  }
  const home = () => studio.language('es')!.items.find((item) => item.row.key === 'nav.home')!;

  it('shows the text the code says before anybody extracts it', async () => {
    await codeSays('Leave the site');
    await studio.refresh();
    expect(home().row.source).toBe('Leave the site');
    expect(home().kind).toBe('outdated');
    expect(await studio.save('es', 'nav.home', 'Salir del sitio', 'Inicio')).toBeNull();
    await soon(() => expect(home().kind).toBe('ready'));
  });

  it('never calls up to date a text written next to an older source', async () => {
    await codeSays('Home');
    await studio.refresh();
    await codeSays('Leave the site');
    expect(await studio.save('es', 'nav.home', 'Portada', 'Inicio')).toBeNull();
    await soon(() => expect(home().row.source).toBe('Leave the site'));
    expect(home().kind).toBe('outdated');
  });

  it('never keeps for a new source a text nobody read next to it', async () => {
    await codeSays('Leave the site');
    await studio.refresh();
    await codeSays('Close the page');
    await studio.keep('es', 'nav.home');
    await soon(() => expect(home().row.source).toBe('Close the page'));
    expect(home().kind).toBe('outdated');
  });

  it('says it stopped when the server goes away', async () => {
    await server.close();
    await studio.pulse();
    await studio.pulse();
    expect(studio.stopped).toBe(true);
    server = await startStudio(await loadConfig(root), { port: 0 });
  });
});
