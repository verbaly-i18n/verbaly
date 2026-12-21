import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  loadDrafts,
  loadState,
  readCatalog,
  recordTranslations,
  resolveConfig,
} from '@verbaly/compiler';
import { startStudio, type StudioServer } from '../../src/server/server';

let studio: StudioServer;
let root: string;

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'verbaly-studio-http-'));
  const dir = join(root, 'locales');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'en.json'), JSON.stringify({ hello: 'Hello' }, null, 2));
  writeFileSync(join(dir, 'es.json'), JSON.stringify({ hello: 'Hola' }, null, 2));
  writeFileSync(
    join(dir, '.verbaly-drafts.json'),
    JSON.stringify({ es: ['hello'] }, null, 2) + '\n',
  );
  const cfg = resolveConfig({ root, dir: 'locales', sourceLocale: 'en', locales: ['en', 'es'] });
  studio = await startStudio(cfg, { port: 0 });
});

afterEach(async () => {
  await studio.close();
  rmSync(root, { recursive: true, force: true });
});

const call = (path: string, init: RequestInit = {}) =>
  fetch(`http://127.0.0.1:${studio.port}${path}`, {
    ...init,
    headers: { host: `127.0.0.1:${studio.port}`, ...(init.headers ?? {}) },
  });

const withToken = (path: string) => `${path}${path.includes('?') ? '&' : '?'}t=${studio.token}`;

describe('guards', () => {
  it('answers 401 without the token the command printed', async () => {
    expect((await call('/api/state')).status).toBe(401);
  });

  // fetch refuses to set Host (forbidden header), so a rebind has to be sent raw
  it('answers 403 to a foreign Host, which is what a DNS rebind looks like', async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port: studio.port,
          path: withToken('/api/state'),
          headers: { host: 'evil.example.com' },
        },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end();
    });
    expect(status).toBe(403);
  });

  it('answers 403 to a cross origin even with the right token', async () => {
    const res = await call(withToken('/api/state'), {
      headers: { origin: 'https://evil.example.com' },
    });
    expect(res.status).toBe(403);
  });
});

describe('the address the command opens, which other users of the machine can read', () => {
  const open = (init?: RequestInit) =>
    call(new URL(studio.openUrl).pathname, { redirect: 'manual', ...init });

  it('goes to the panel with its key once, and never again', async () => {
    expect(studio.openUrl).not.toContain(studio.token);
    const first = await open();
    expect(first.status).toBe(302);
    expect(first.headers.get('location')).toBe(`/?t=${studio.token}`);
    expect(first.headers.get('cache-control')).toBe('no-store');
    const second = await open();
    expect(second.status).toBe(404);
    expect(second.headers.get('location')).toBeNull();
  });

  it('gives nothing to somebody who guesses, and stays good for who was sent', async () => {
    expect((await call('/open/', { redirect: 'manual' })).status).toBe(404);
    expect((await call('/open/kQ7pVn2XsL4b', { redirect: 'manual' })).status).toBe(404);
    expect((await open()).status).toBe(302);
  });

  it('is refused to a foreign Host, as everything else', async () => {
    const status = await new Promise<number>((resolve, reject) => {
      const { port, pathname: path } = new URL(studio.openUrl);
      const headers = { host: 'evil.example.com' };
      const req = request({ host: '127.0.0.1', port, path, headers }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', reject);
      req.end();
    });
    expect(status).toBe(403);
    expect((await open()).status).toBe(302);
  });
});

describe('what keeps the panel and an agent apart', () => {
  const body = (value: unknown, method = 'POST') => ({
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(value),
  });
  const es = () => readFileSync(join(root, 'locales', 'es.json'), 'utf8');
  const agent = (text: string) =>
    writeFileSync(join(root, 'locales', 'es.json'), JSON.stringify({ hello: text }));

  it('answers a mark that moves when a file does, the same one the state was read at', async () => {
    const pulse = async () => (await (await call(withToken('/api/pulse'))).json()).rev as string;
    const state = await (await call(withToken('/api/state'))).json();
    expect(state.rev).toBe(await pulse());
    agent('Buenas noches');
    expect(await pulse()).not.toBe(state.rev);
  });

  it('answers 409 with the text on disk, so the panel can ask which one stays', async () => {
    agent('Buenas noches');
    const res = await call(
      withToken('/api/message/es/hello'),
      body({ text: 'Ey', was: 'Hola' }, 'PUT'),
    );
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: '[verbaly] es.json changed while you were writing',
      now: 'Buenas noches',
    });
    expect(es()).toContain('Buenas noches');
  });

  it('undoes a save with what the save answered, and refuses a stamp that is not one', async () => {
    const saved = await (
      await call(withToken('/api/message/es/hello'), body({ text: 'Ey' }, 'PUT'))
    ).json();
    const undo = { locale: 'es', key: 'hello', was: 'Ey', undo: saved.undo };
    const bad = { ...undo, undo: { ...saved.undo, stamp: '../../x' } };
    const alsoBad = { ...undo, undo: { ...saved.undo, approved: '../../x' } };
    expect((await call(withToken('/api/restore'), body(alsoBad))).status).toBe(400);
    expect((await call(withToken('/api/restore'), body(bad))).status).toBe(400);
    expect((await call(withToken('/api/restore'), body({ key: 'hello' }))).status).toBe(400);
    expect((await call(withToken('/api/restore'), body(undo))).status).toBe(200);
    expect(es()).toContain('Hola');
  });

  // the first request comes after: what an agent wrote in between is a change since the start
  it('compares a project outside git with the texts it had when it started', async () => {
    agent('Buenas noches');
    const res = await call(withToken('/api/changes'));
    expect(await res.json()).toMatchObject({
      git: false,
      since: 'start',
      changes: [{ locale: 'es', key: 'hello', before: 'Hola', now: 'Buenas noches' }],
      files: [],
    });
    const back = await call(withToken('/api/restore'), body({ locale: 'es', key: 'hello' }));
    expect(await back.json()).toMatchObject({ text: 'Hola' });
    expect(es()).toContain('Hola');
  });

  it('marks as read only the texts that were on screen', async () => {
    agent('Buenas noches');
    const texts = { hello: 'Hola' };
    const res = await call(
      withToken('/api/approve'),
      body({ locale: 'es', keys: ['hello'], texts }),
    );
    expect(await res.json()).toEqual({ locale: 'es', approved: 0, keys: [], byAgent: {} });
  });
});

describe('routes', () => {
  // Proved able to fail by answering 404 like /api/job/:id does: the panel treats that as an error.
  it('says nothing is running rather than failing, so a reload can ask at boot', async () => {
    const response = await call(withToken('/api/job'));

    expect(response.status).toBe(200);
    expect(await response.json()).toBeNull();
  });

  it('serves the whole project in one shot', async () => {
    const res = await call(withToken('/api/state'));
    expect(res.status).toBe(200);
    const state = (await res.json()) as Record<string, unknown>;
    expect(state.sourceLocale).toBe('en');
    expect(state.locales).toEqual(['en', 'es']);
    expect((state.catalogs as Record<string, unknown>).es).toEqual({ hello: 'Hola' });
    expect(state.drafts).toEqual({ es: ['hello'] });
  });

  it('serves what doctor reports', async () => {
    const res = await call(withToken('/api/health'));
    expect(res.status).toBe(200);
    expect(Array.isArray((await res.json()).entries)).toBe(true);
  });

  it('writes a translation and clears its draft in the same call', async () => {
    const res = await call(withToken('/api/message/es/hello'), {
      method: 'PUT',
      body: JSON.stringify({ text: 'Buenas' }),
    });
    expect(await res.json()).toEqual({
      locale: 'es',
      key: 'hello',
      text: 'Buenas',
      clearedDraft: true,
      undo: { text: 'Hola', draft: true },
    });
    expect(loadDrafts(resolveConfig({ root, dir: 'locales' }))).toEqual({});
  });

  it('refuses a body without text', async () => {
    const res = await call(withToken('/api/message/es/hello'), { method: 'PUT', body: '{}' });
    expect(res.status).toBe(400);
  });

  it('approves a whole locale', async () => {
    const res = await call(withToken('/api/approve'), {
      method: 'POST',
      body: JSON.stringify({ locale: 'es' }),
    });
    expect(await res.json()).toEqual({ locale: 'es', approved: 1, keys: ['hello'], byAgent: {} });
  });

  it('undoes an approval when asked, and refuses to guess what to put back', async () => {
    const approved = await call(withToken('/api/approve'), {
      method: 'POST',
      body: JSON.stringify({ locale: 'es' }),
    });
    expect((await approved.json()).keys).toEqual(['hello']);

    const blind = await call(withToken('/api/approve'), {
      method: 'POST',
      body: JSON.stringify({ locale: 'es', undo: true }),
    });
    expect(blind.status).toBe(400);
    expect((await blind.json()).error).toContain('keys');

    const back = await call(withToken('/api/approve'), {
      method: 'POST',
      body: JSON.stringify({ locale: 'es', keys: ['hello'], undo: true }),
    });
    expect(back.status).toBe(200);
    expect(loadDrafts(resolveConfig({ root, dir: 'locales' }))).toEqual({ es: ['hello'] });
  });

  it('keeps a translation of an older text and puts it back, and refuses a stamp it never made', async () => {
    const cfg = resolveConfig({ root, dir: 'locales' });
    const post = (body: unknown) =>
      call(withToken('/api/keep'), { method: 'POST', body: JSON.stringify(body) });
    recordTranslations(cfg, { hello: 'An older hello' }, [
      { locale: 'es', entries: [{ key: 'hello', text: readCatalog(cfg, 'es').hello! }] },
    ]);
    const before = loadState(cfg);

    const kept = await (await post({ locale: 'es', keys: ['hello'] })).json();
    expect(kept).toMatchObject({ locale: 'es', keys: ['hello'], undo: { drafts: ['hello'] } });
    expect(loadState(cfg)).not.toEqual(before);

    const back = await post({ locale: 'es', undo: kept.undo });
    expect(await back.json()).toMatchObject({ locale: 'es', keys: ['hello'] });
    expect(loadState(cfg)).toEqual(before);

    for (const body of [
      { locale: 'es' },
      { keys: ['hello'] },
      { locale: 'es', undo: { stamps: { hello: 'anything' }, drafts: [] } },
      { locale: 'es', undo: { stamps: {}, drafts: [] } },
      { locale: 'es', undo: 'hello' },
    ]) {
      expect((await post(body)).status).toBe(400);
    }
    expect(loadState(cfg)).toEqual(before);
  });

  it('answers 404 naming the route it does not have', async () => {
    const res = await call(withToken('/api/nope'));
    expect(res.status).toBe(404);
    expect((await res.json()).error).toContain('/api/nope');
  });

  it('turns a refused write into a 400 with the reason, never a stack trace', async () => {
    const res = await call(withToken('/api/message/en/hello'), {
      method: 'PUT',
      body: JSON.stringify({ text: 'Hi' }),
    });
    expect(res.status).toBe(400);
    const error = (await res.json()).error as string;
    expect(error).toContain('source text lives in your code');
    expect(error).not.toContain('at ');
  });

  // Proved able to fail by moving the URL constructor out of handle()'s try: the process dies.
  it('answers // instead of dying on it, and is still serving afterwards', async () => {
    const res = await call('//');
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await call(withToken('/api/state'))).status).toBe(200);
  });

  it('refuses a key whose percent-encoding is broken', async () => {
    const res = await call(withToken('/api/message/es/%E0%A4%A'), {
      method: 'PUT',
      body: JSON.stringify({ text: 'Hola' }),
    });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('percent-encoding');
  });

  it('refuses a body that is not a JSON object', async () => {
    const res = await call(withToken('/api/message/es/hello'), { method: 'PUT', body: '[]' });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toContain('JSON object');
  });

  // A local tool still reads whatever a page on this machine posts at it.
  it('refuses a body over the cap instead of buffering it', async () => {
    const res = await call(withToken('/api/message/es/hello'), {
      method: 'PUT',
      body: JSON.stringify({ text: 'x'.repeat(1_100_000) }),
    });
    expect(res.status).toBe(413);
  });

  // Proved able to fail by sending error.message raw from handle()'s catch.
  it('never puts the absolute path of the project in an answer', async () => {
    writeFileSync(join(root, 'locales', 'es.json'), '{ not json');
    const res = await call(withToken('/api/message/es/hello'), {
      method: 'PUT',
      body: JSON.stringify({ text: 'Buenas' }),
    });
    expect(res.status).toBe(500);
    const error = (await res.json()).error as string;
    expect(error).toContain('es.json');
    expect(error).not.toContain(root);
  });

  // Proved able to fail by keeping the problem's error.message raw: the message named the root.
  it('writes a problem the state reports the way an error answer writes it', async () => {
    writeFileSync(join(root, 'locales', 'es.json'), '{ not json');
    const res = await call(withToken('/api/state'));
    expect(res.status).toBe(200);
    const { problems } = (await res.json()) as { problems: { scope: string; message: string }[] };
    const problem = problems.find((entry) => entry.scope === 'es')!;
    expect(problem.message).toContain('es.json is not valid JSON');
    expect(problem.message).not.toContain(root);
  });
  // Proved able to fail by passing the lock's problem through raw: it named verbaly.lock by root.
  it('writes the problem of a lock it cannot read the way an error answer writes it', async () => {
    writeFileSync(join(root, 'verbaly.lock'), '{ not json');
    const res = await call(withToken('/api/state'));
    const { problems } = (await res.json()) as { problems: { scope: string; message: string }[] };
    const problem = problems.find((entry) => entry.scope === 'verbaly.lock')!;
    expect(problem.message).toContain('verbaly.lock is not valid JSON');
    expect(problem.message).not.toContain(root);
  });
  // the fixture is a temporary directory with no repository, which is a real project state
  it('answers the row menu about a key, and says so when there is no git to ask', async () => {
    const res = await call(withToken('/api/commit/hello'));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ key: 'hello', commit: null, reason: 'nogit' });
  });

  it('reads a key with a dot in it, because that is what a group looks like', async () => {
    const res = await call(withToken('/api/commit/' + encodeURIComponent('nav.docs')));
    expect((await res.json()).key).toBe('nav.docs');
  });

  // ST-14: "See" under a commit asks for its texts, and git is never handed anything else
  it('answers the texts of a commit, and refuses what is not the name of one', async () => {
    const none = await call(withToken('/api/history/0123456789abcdef0123456789abcdef01234567'));
    expect(none.status).toBe(200);
    expect(await none.json()).toEqual({ changes: [] });
    const odd = await call(withToken('/api/history/' + encodeURIComponent('HEAD --all')));
    expect(odd.status).toBe(400);
  });
});
