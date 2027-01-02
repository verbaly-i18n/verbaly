import * as compiler from '@verbaly/compiler';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generatedDir } from '../src/codegen';
import { startWatcher, stopWatcher } from '../src/watch';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) stopWatcher(root);
  vi.restoreAllMocks();
});

function makeProject() {
  const root = mkdtempSync(join(tmpdir(), 'verbaly-next-watch-'));
  mkdirSync(join(root, 'locales'));
  writeFileSync(join(root, 'locales', 'en.json'), '{}');
  mkdirSync(join(root, 'src'));
  roots.push(root);
  return compiler.resolveConfig({ root, sourceLocale: 'en', locales: ['en'] });
}

// a stalled disk delivers an event seconds late, and a lost one never comes: only that one fails
const EVENT = 20_000;
const COMPILER_TIMEOUT = 90_000;

// a loaded machine delays the sync's own follow-up refresh, so wait until the count stops moving
async function quiet(count: () => number, window = 600, limit = 10_000): Promise<number> {
  const until = Date.now() + limit;
  let last = count();
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, window));
    const now = count();
    if (now === last || Date.now() > until) return now;
    last = now;
  }
}

// macOS starts FSEvents after watch() returns and drops what changed before: probe until heard
async function startLive(base: typeof compiler, cfg: compiler.ResolvedConfig): Promise<void> {
  const heard: string[] = [];
  const watchTree: typeof compiler.watchTree = (root, options, onFile) =>
    base.watchTree(root, options, (file) => {
      heard.push(String(file).replaceAll('\\', '/'));
      onFile(file);
    });
  startWatcher({ ...base, watchTree } as typeof compiler, cfg, {});
  // a .txt is neither code nor a catalog, so the probe itself never starts a run
  await vi.waitFor(
    () => {
      writeFileSync(join(cfg.root, 'src', 'probe.txt'), String(Date.now()));
      expect(heard).toContain('src/probe.txt');
    },
    { timeout: EVENT, interval: 100 },
  );
}

describe('startWatcher', { timeout: COMPILER_TIMEOUT }, () => {
  it('re-extracts on a source change and regenerates the runtime modules', async () => {
    const cfg = makeProject();
    await startLive(compiler, cfg);
    writeFileSync(join(cfg.root, 'src', 'page.tsx'), 'export const x = t`Fresh text`;\n');
    await vi.waitFor(
      () => {
        const en = JSON.parse(readFileSync(join(cfg.root, 'locales', 'en.json'), 'utf8')) as Record<
          string,
          string
        >;
        expect(Object.values(en)).toContain('Fresh text');
      },
      { timeout: EVENT },
    );
    await vi.waitFor(
      () => expect(existsSync(join(generatedDir(cfg.root), 'index.js'))).toBe(true),
      { timeout: EVENT },
    );
  });

  it('names a file outside include that is saved while it runs', async () => {
    const own = { ...makeProject(), include: ['src/**/*.tsx'] };
    mkdirSync(join(own.root, 'components'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await startLive(compiler, own);
    writeFileSync(join(own.root, 'components', 'late.tsx'), 'export const x = t`Late`;\n');
    await vi.waitFor(
      () => expect(warn.mock.calls.flat().join()).toContain('components/late.tsx uses t`…`'),
      { timeout: EVENT },
    );
  });

  it('is one watcher per root: a second start returns the existing dispose', () => {
    const cfg = makeProject();
    const dispose = startWatcher(compiler, cfg, {});
    expect(startWatcher(compiler, cfg, {})).toBe(dispose);
  });

  it('warns and keeps running when extraction fails', async () => {
    const cfg = makeProject();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let calls = 0;
    const failing = {
      ...compiler,
      extractProject: async (config: compiler.ResolvedConfig) => {
        calls += 1;
        if (calls === 1) throw new Error('boom');
        return compiler.extractProject(config);
      },
    } as typeof compiler;
    await startLive(failing, cfg);
    writeFileSync(join(cfg.root, 'src', 'a.tsx'), 'export const a = t`One`;\n');
    await vi.waitFor(
      () =>
        expect(warn.mock.calls.map((c) => c.join(' ')).join('\n')).toContain(
          'live extraction paused: boom',
        ),
      { timeout: EVENT },
    );
    writeFileSync(join(cfg.root, 'src', 'b.tsx'), 'export const b = t`Two`;\n');
    await vi.waitFor(() => expect(calls).toBeGreaterThan(1), { timeout: EVENT });
  });

  // Proved able to fail with the old warn: it printed the Error with a stack and a code frame.
  it('says in one line why a catalog saved with broken JSON paused it', async () => {
    const cfg = makeProject();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await startLive(compiler, cfg);
    writeFileSync(join(cfg.root, 'locales', 'en.json'), '{ "half": ');
    await vi.waitFor(() => expect(warn).toHaveBeenCalled(), { timeout: EVENT });
    const [line, ...rest] = warn.mock.calls[0]!;
    expect(rest).toEqual([]);
    expect(String(line)).toMatch(
      /^\[verbaly\] live extraction paused: .*en\.json is not valid JSON/,
    );
    expect(String(line)).not.toContain('\n');
  });

  it('queues a change landing mid-run instead of dropping it', async () => {
    const cfg = makeProject();
    let runs = 0;
    const slow = {
      ...compiler,
      extractProject: async (config: compiler.ResolvedConfig) => {
        runs += 1;
        await new Promise((resolve) => setTimeout(resolve, 500));
        return compiler.extractProject(config);
      },
    } as typeof compiler;
    await startLive(slow, cfg);
    writeFileSync(join(cfg.root, 'src', 'a.tsx'), 'export const a = t`One`;\n');
    await vi.waitFor(() => expect(runs).toBe(1), { timeout: EVENT });
    // first run sleeps: this change must queue and produce a second run
    writeFileSync(join(cfg.root, 'src', 'b.tsx'), 'export const b = t`Two`;\n');
    await vi.waitFor(() => expect(runs).toBe(2), { timeout: EVENT });
  });

  it('ignores its own generated writes and catalog noise it did not cause', async () => {
    const cfg = makeProject();
    let runs = 0;
    const counting = {
      ...compiler,
      extractProject: async (config: compiler.ResolvedConfig) => {
        runs += 1;
        return compiler.extractProject(config);
      },
    } as typeof compiler;
    await startLive(counting, cfg);
    writeFileSync(join(cfg.root, 'src', 'a.tsx'), 'export const a = t`One`;\n');
    // the first run saves en.json and so starts a second, later than quiet waits on a slow machine
    await vi.waitFor(() => expect(runs).toBeGreaterThan(1), { timeout: EVENT });
    const settled = await quiet(() => runs);
    // .verbaly, .next, node_modules and .d.ts writes must never retrigger
    mkdirSync(join(cfg.root, '.next'), { recursive: true });
    writeFileSync(join(cfg.root, '.next', 'trace.js'), '');
    mkdirSync(join(cfg.root, 'node_modules', 'x'), { recursive: true });
    writeFileSync(join(cfg.root, 'node_modules', 'x', 'index.js'), '');
    writeFileSync(join(cfg.root, 'verbaly.d.ts'), 'declare const x: 1;\n');
    // the state sidecar this pipeline writes sits in the catalog directory and changes no message
    writeFileSync(join(cfg.root, 'locales', '.verbaly-state.json'), '{"drafts":{}}');
    // the temporary file of a catalog saved whole, before it replaces es.json
    writeFileSync(join(cfg.root, 'locales', '.es.json.4242.0.tmp'), '{}');
    expect(await quiet(() => runs)).toBe(settled);
  });

  it('a catalog edit triggers a refresh', async () => {
    const cfg = makeProject();
    let runs = 0;
    const counting = {
      ...compiler,
      extractProject: async (config: compiler.ResolvedConfig) => {
        runs += 1;
        return compiler.extractProject(config);
      },
    } as typeof compiler;
    await startLive(counting, cfg);
    writeFileSync(join(cfg.root, 'locales', 'en.json'), '{"hand":"Edited"}');
    await vi.waitFor(() => expect(runs).toBeGreaterThan(0), { timeout: EVENT });
  });

  it('re-extracts when a branch switch overflows the watcher and the names are lost', async () => {
    const cfg = makeProject();
    let overflow: ((file: null) => void) | undefined;
    let include: readonly string[] | undefined;
    const lossy = {
      ...compiler,
      watchTree: (...[, options, onFile]: Parameters<typeof compiler.watchTree>) => {
        overflow = onFile;
        include = options.include;
        return () => {};
      },
    } as typeof compiler;
    startWatcher(lossy, cfg, {});
    expect(include).toEqual(cfg.include);
    writeFileSync(join(cfg.root, 'src', 'page.tsx'), 'export const x = t`From the branch`;\n');
    overflow!(null);
    await vi.waitFor(
      () =>
        expect(readFileSync(join(cfg.root, 'locales', 'en.json'), 'utf8')).toContain(
          'From the branch',
        ),
      { timeout: EVENT },
    );
  });

  it('stopWatcher is safe on an unknown root', () => {
    expect(() => stopWatcher(join(tmpdir(), 'never-watched'))).not.toThrow();
  });
});
