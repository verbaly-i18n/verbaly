import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, recordTranslations, type ResolvedConfig } from '@verbaly/compiler';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { liveProject, revision } from '../../src/project/live';

let root: string;
let cfg: ResolvedConfig;

const at = (...path: string[]) => join(root, ...path);
const put = (locale: string, catalog: Record<string, string>) =>
  writeFileSync(at('locales', `${locale}.json`), JSON.stringify(catalog, null, 2) + '\n');
const config = (locales: string[]) =>
  writeFileSync(at('verbaly.config.json'), JSON.stringify({ locales, include: [] }));

beforeEach(async () => {
  root = mkdtempSync(join(tmpdir(), 'verbaly-studio-live-'));
  mkdirSync(at('locales'));
  put('en', { hello: 'Hello {name}', bye: 'Bye' });
  put('es', { hello: 'Hola {name}', bye: 'Adiós' });
  config(['en', 'es']);
  cfg = await loadConfig(root);
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('the mark the panel asks for once a second', () => {
  it('holds while nothing is written, and moves with a catalog', async () => {
    const first = await revision(cfg);
    expect(await revision(cfg)).toBe(first);
    put('es', { hello: 'Buenas {name}', bye: 'Adiós' });
    expect(await revision(cfg)).not.toBe(first);
  });

  // Proved able to fail by leaving STATE_FILE out: an approval in the CLI would never show.
  it('moves with the lock, which says who wrote a text', async () => {
    const first = await revision(cfg);
    const entries = [{ key: 'bye', text: 'Adiós' }];
    recordTranslations(cfg, { bye: 'Bye' }, [{ locale: 'es', entries, draft: true }]);
    expect(await revision(cfg)).not.toBe(first);
  });

  it('moves when a file is written again at the same size', async () => {
    const first = await revision(cfg);
    utimesSync(at('locales', 'es.json'), new Date(), new Date(Date.now() + 5000));
    expect(await revision(cfg)).not.toBe(first);
  });

  // The bug: the first answer was kept for ever, so no commit was ever noticed in that session.
  it('looks for the repository again when there was none the first time', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    try {
      await revision(cfg);
      const env = Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'));
      execFileSync('git', ['init', '-q'], { cwd: root, env: Object.fromEntries(env) });
      vi.advanceTimersByTime(60_000);
      const first = await revision(cfg);
      writeFileSync(at('.git', 'HEAD'), 'ref: refs/heads/another-branch\n');
      expect(await revision(cfg)).not.toBe(first);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('a config that changes while Studio is open', () => {
  it('brings the language an agent added', async () => {
    const project = liveProject(cfg, () => loadConfig(root));
    config(['en', 'es', 'it']);
    await project.sync();
    expect(project.cfg.locales).toEqual(['en', 'es', 'it']);
  });

  // Proved able to fail by letting the error out: every route would answer 500 for a half edit.
  it('keeps the last one that read when the new one is broken, says why, and recovers', async () => {
    const project = liveProject(cfg, () => loadConfig(root));
    writeFileSync(at('verbaly.config.json'), '{ "locales": ["en",');
    await project.sync();
    expect(project.cfg.locales).toEqual(['en', 'es']);
    expect(project.problem).toContain('is not valid JSON');
    expect(project.problem).not.toContain(root);

    config(['en', 'es', 'fr']);
    await project.sync();
    expect(project.problem).toBeUndefined();
    expect(project.cfg.locales).toEqual(['en', 'es', 'fr']);
  });

  it('finds a catalog that appeared in a project that never listed its languages', async () => {
    writeFileSync(at('verbaly.config.json'), JSON.stringify({ include: [] }));
    const project = liveProject(await loadConfig(root), () => loadConfig(root));
    put('pt', {});
    await project.sync();
    expect(project.cfg.locales).toContain('pt');
  });

  // The bug: the second request answered without the language, with a mark that never moved again.
  it('makes every request wait for the config that is being read', async () => {
    let arrive = () => {};
    const slow = new Promise<void>((resolve) => (arrive = resolve));
    const project = liveProject(cfg, () => slow.then(() => loadConfig(root)));
    const before = await revision(project.cfg);
    config(['en', 'es', 'it']);
    const first = project.sync();
    const second = project.sync().then(() => project.cfg.locales);
    arrive();
    await first;
    expect(await second).toEqual(['en', 'es', 'it']);
    expect(await revision(project.cfg)).not.toBe(before);
  });

  // The bug: what was saved during a read counted as read, and that language never came.
  it('reads again what was saved while the last read was running', async () => {
    let saved = false;
    const project = liveProject(cfg, async () => {
      const read = await loadConfig(root);
      if (!saved) config(['en', 'es', 'it', 'fr']);
      saved = true;
      return read;
    });
    config(['en', 'es', 'it']);
    await project.sync();
    await project.sync();
    expect(project.cfg.locales).toEqual(['en', 'es', 'it', 'fr']);
  });

  // two at once can end in the other order, and the older config would be the one that stays
  it('never runs two reads at once', async () => {
    let now = 0;
    let most = 0;
    const project = liveProject(cfg, async () => {
      most = Math.max(most, ++now);
      const read = await loadConfig(root);
      await new Promise((resolve) => setTimeout(resolve, 20));
      now--;
      return read;
    });
    config(['en', 'es', 'it']);
    const first = project.sync();
    config(['en', 'es', 'it', 'fr']);
    await Promise.all([first, project.sync(), project.sync()]);
    expect(most).toBe(1);
    expect(project.cfg.locales).toEqual(['en', 'es', 'it', 'fr']);
  });

  it('leaves the config alone when nobody said how to read it again', async () => {
    const project = liveProject(cfg);
    config(['en']);
    await project.sync();
    expect(project.cfg).toBe(cfg);
  });
});
