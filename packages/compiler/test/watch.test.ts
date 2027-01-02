import { EventEmitter } from 'node:events';
import fs, { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolveConfig, type ResolvedConfig } from '../src/config/config';
import { watchProject, watchTree } from '../src/emit/watch';

// a stalled disk delivers an event seconds late and a lost one never comes: only that one fails
const EVENT = 20_000;
// a test waits for a few of them, one after another
const SEVERAL = { timeout: EVENT * 4 };

type Listener = (event: string, file: string | null) => void;

// the listener of each watched directory, to send what a full buffer sends: an event with no name
async function withListeners(
  body: (listeners: Map<string, Listener>) => Promise<void>,
  deaf?: string,
): Promise<void> {
  const listeners = new Map<string, Listener>();
  const real = fs.watch as unknown as (...args: unknown[]) => fs.FSWatcher;
  const spied = vi.spyOn(fs, 'watch').mockImplementation(((
    path: string,
    options: fs.WatchOptions,
    listener: Listener,
  ) => {
    // on Linux Node watches each entry of a tree through this same function, with no recursive
    if (options.recursive !== undefined) listeners.set(join(path), listener);
    return real(path, options, join(path) === deaf ? () => {} : listener);
  }) as unknown as typeof fs.watch);
  syncBuiltinESMExports();
  try {
    await body(listeners);
  } finally {
    spied.mockRestore();
    syncBuiltinESMExports();
  }
}

function makeProject() {
  const root = mkdtempSync(join(tmpdir(), 'verbaly-watch-'));
  mkdirSync(join(root, 'locales'), { recursive: true });
  writeFileSync(join(root, 'locales', 'en.json'), '{}');
  mkdirSync(join(root, 'src'));
  return resolveConfig({ root });
}

// waits until the count stops moving, so a change still on its way is not counted later
async function quiet(count: () => number, window = 300, limit = 5000): Promise<void> {
  const until = Date.now() + limit;
  for (let last = count(); Date.now() < until;) {
    await new Promise((resolve) => setTimeout(resolve, window));
    if (count() === last) return;
    last = count();
  }
}

// macOS starts FSEvents after watch() returns and drops what changed before: probe until heard
async function watchLive(
  cfg: ResolvedConfig,
  run: () => Promise<void>,
  debounce: number,
): Promise<() => void> {
  let live = false;
  let probes = 0;
  const stop = watchProject(cfg, () => (live ? run() : Promise.resolve(void (probes += 1))), {
    debounce,
  });
  try {
    await vi.waitFor(
      () => {
        if (probes === 0) writeFileSync(join(cfg.root, 'src', 'probe.ts'), String(Date.now()));
        expect(probes).toBeGreaterThan(0);
      },
      // a probe sooner than the debounce restarts it, and the run it waits for never comes
      { timeout: EVENT, interval: debounce + 200 },
    );
    await quiet(() => probes);
  } catch (error) {
    stop();
    throw error;
  }
  live = true;
  return stop;
}

describe('watchProject', SEVERAL, () => {
  it('names a file outside include that is saved while it runs', async () => {
    const cfg = { ...makeProject(), include: ['src/**/*.ts'] };
    mkdirSync(join(cfg.root, 'components'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const stop = await watchLive(cfg, async () => {}, 10);
    try {
      writeFileSync(join(cfg.root, 'components', 'late.ts'), 'export const x = t`Late`;\n');
      await vi.waitFor(
        () => expect(warn.mock.calls.flat().join()).toContain('components/late.ts uses t`…`'),
        { timeout: EVENT },
      );
    } finally {
      stop();
      warn.mockRestore();
    }
  });

  it('runs on source changes and ignores catalog and dts writes', async () => {
    const cfg = makeProject();
    let runs = 0;
    const stop = await watchLive(
      cfg,
      async () => {
        runs += 1;
      },
      10,
    );
    try {
      writeFileSync(join(cfg.root, 'src', 'app.ts'), 't`Hola`;');
      await vi.waitFor(() => expect(runs).toBeGreaterThan(0), { timeout: EVENT });
      // one save can be told twice, further apart than this debounce
      await quiet(() => runs);
      const settled = runs;
      writeFileSync(join(cfg.root, 'locales', 'en.json'), '{"a":"A"}');
      writeFileSync(join(cfg.root, 'verbaly.d.ts'), 'declare const x: string;');
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(runs).toBe(settled);
    } finally {
      stop();
    }
  });

  it('queues a change that lands mid-run and re-runs after', async () => {
    const cfg = makeProject();
    let runs = 0;
    const stop = await watchLive(
      cfg,
      async () => {
        runs += 1;
        await new Promise((resolve) => setTimeout(resolve, 400));
      },
      10,
    );
    try {
      writeFileSync(join(cfg.root, 'src', 'a.ts'), 't`a`;');
      await vi.waitFor(() => expect(runs).toBe(1), { timeout: EVENT });
      // the first run is still sleeping: this change must queue, not get lost
      writeFileSync(join(cfg.root, 'src', 'b.ts'), 't`b`;');
      await vi.waitFor(() => expect(runs).toBe(2), { timeout: EVENT });
    } finally {
      stop();
    }
  });

  it('survives a failing run and keeps watching', async () => {
    const cfg = makeProject();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let runs = 0;
    const stop = await watchLive(
      cfg,
      async () => {
        runs += 1;
        if (runs === 1) throw new Error('boom');
      },
      10,
    );
    try {
      writeFileSync(join(cfg.root, 'src', 'a.ts'), 't`a`;');
      await vi.waitFor(() => expect(runs).toBe(1), { timeout: EVENT });
      await vi.waitFor(() =>
        expect(warn.mock.calls.map((c) => c.join(' ')).join('\n')).toContain('watch run failed'),
      );
      writeFileSync(join(cfg.root, 'src', 'b.ts'), 't`b`;');
      await vi.waitFor(() => expect(runs).toBe(2), { timeout: EVENT });
    } finally {
      stop();
      warn.mockRestore();
    }
  });

  it('coalesces a burst of changes into one run', async () => {
    const cfg = makeProject();
    let runs = 0;
    const stop = await watchLive(
      cfg,
      async () => {
        runs += 1;
      },
      150,
    );
    try {
      for (let i = 0; i < 5; i += 1) {
        writeFileSync(join(cfg.root, 'src', `f${i}.ts`), 't`x`;');
      }
      await vi.waitFor(() => expect(runs).toBeGreaterThan(0), { timeout: EVENT });
      await new Promise((resolve) => setTimeout(resolve, 400));
      expect(runs).toBe(1);
    } finally {
      stop();
    }
  });
});

describe('a burst that overflows the watcher', SEVERAL, () => {
  it('runs again when the names of the changed files are lost', async () => {
    const cfg = makeProject();
    let runs = 0;
    await withListeners(async (listeners) => {
      const stop = watchProject(cfg, async () => void (runs += 1), { debounce: 10 });
      try {
        const overflowed = listeners.get(join(cfg.root, 'src')) ?? listeners.get(join(cfg.root));
        overflowed!('change', null);
        await vi.waitFor(() => expect(runs).toBe(1), { timeout: EVENT });
      } finally {
        stop();
      }
    });
  });

  it('looks at the top level again when the root is the one that overflowed', async () => {
    const root = mkdtempSync(join(tmpdir(), 'verbaly-root-'));
    const seen: (string | null)[] = [];
    // the root hears nothing on its own, so only the overflow can tell it about app
    await withListeners(async (listeners) => {
      const close = watchTree(root, { native: false }, (file) => seen.push(file));
      try {
        mkdirSync(join(root, 'app'));
        listeners.get(root)!('rename', null);
        expect(seen).toEqual([null]);
        await vi.waitFor(
          () => {
            writeFileSync(join(root, 'app', 'page.tsx'), String(Date.now()));
            expect(seen.map((file) => file?.split(sep).join('/'))).toContain('app/page.tsx');
          },
          { timeout: EVENT, interval: 100 },
        );
      } finally {
        close();
      }
    }, root);
  });

  it('says the names are lost for a folder that arrives with code already in it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'verbaly-arrives-'));
    const seen: (string | null)[] = [];
    await withListeners(async (listeners) => {
      const close = watchTree(root, { native: false }, (file) => seen.push(file));
      try {
        mkdirSync(join(root, 'app'));
        writeFileSync(join(root, 'app', 'page.tsx'), '');
        listeners.get(root)!('rename', 'app');
        expect(seen).toEqual([null]);
        // and once more when it goes, with the code it held
        rmSync(join(root, 'app'), { recursive: true });
        listeners.get(root)!('rename', 'app');
        expect(seen.filter((file) => file === null).length).toBeGreaterThan(1);
      } finally {
        close();
      }
    }, root);
  });

  it('a late error of the folder that was removed never stops the one made again', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const root = mkdtempSync(join(tmpdir(), 'verbaly-late-'));
    mkdirSync(join(root, 'app'));
    const opened: EventEmitter[] = [];
    const spied = vi.spyOn(fs, 'watch').mockImplementation(((path: string) => {
      const watcher = Object.assign(new EventEmitter(), { close: vi.fn() });
      if (String(path).endsWith('app')) opened.push(watcher);
      return watcher;
    }) as unknown as typeof fs.watch);
    syncBuiltinESMExports();
    try {
      const close = watchTree(root, { native: false }, () => {});
      const listener = (spied.mock.calls[0] as unknown[])[2] as Listener;
      listener('rename', 'app');
      expect(opened).toHaveLength(2);
      opened[0]!.emit('error', new Error('EPERM: operation not permitted, watch'));
      expect((opened[1] as unknown as { close: () => void }).close).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
      close();
    } finally {
      spied.mockRestore();
      syncBuiltinESMExports();
      warn.mockRestore();
    }
  });

  // git writes .git/index.lock first and a bundler writes .next: either one fills a shared buffer
  it.runIf(process.platform === 'win32')('on Windows hears the code and never .git', async () => {
    const cfg = makeProject();
    mkdirSync(join(cfg.root, '.git'));
    const seen: string[] = [];
    const close = watchTree(cfg.root, {}, (file) => seen.push(String(file).split(sep).join('/')));
    try {
      writeFileSync(join(cfg.root, '.git', 'index.lock'), '');
      writeFileSync(join(cfg.root, 'src', 'app.ts'), '');
      await vi.waitFor(() => expect(seen).toContain('src/app.ts'), { timeout: EVENT });
      expect(seen.filter((file) => file.startsWith('.git/'))).toEqual([]);
    } finally {
      close();
    }
  });

  it.skipIf(process.platform === 'darwin')('hears a dot folder that include names', async () => {
    const root = mkdtempSync(join(tmpdir(), 'verbaly-dot-'));
    mkdirSync(join(root, '.vitepress', 'theme'), { recursive: true });
    mkdirSync(join(root, '.cache'));
    const cfg = resolveConfig({ root, include: ['docs/**/*.vue', './{.vitepress,src}/**/*.vue'] });
    await withListeners(async (listeners) => {
      // through watchTree, which the CLI and Next both hand their include
      for (const start of [
        () => watchProject(cfg, async () => {}),
        () => watchTree(root, { keep: 'locales', include: cfg.include }, () => {}),
      ]) {
        listeners.clear();
        start()();
        expect(listeners.has(join(root, '.vitepress'))).toBe(true);
        expect(listeners.has(join(root, '.cache'))).toBe(false);
      }
    });
  });
});

// forced by hand on every platform: it is the one that runs where Node cannot watch a tree
describe('watchTree without a native tree watch', SEVERAL, () => {
  const closers: (() => void)[] = [];
  afterEach(() => {
    for (const close of closers.splice(0)) close();
  });

  async function tree(options: { keep?: string } = {}) {
    const root = mkdtempSync(join(tmpdir(), 'verbaly-tree-'));
    mkdirSync(join(root, 'src', 'deep'), { recursive: true });
    mkdirSync(join(root, 'node_modules', 'pkg'), { recursive: true });
    mkdirSync(join(root, '.next'));
    mkdirSync(join(root, '.i18n'));
    const seen: string[] = [];
    const record = (file: string | null) => seen.push(String(file).split(sep).join('/'));
    closers.push(watchTree(root, { native: false, ...options }, record));
    // macOS starts FSEvents after watch() returns: a directory made before then is never heard
    await vi.waitFor(
      () => {
        writeFileSync(join(root, 'probe.txt'), String(Date.now()));
        expect(seen).toContain('probe.txt');
      },
      { timeout: EVENT, interval: 100 },
    );
    return { root, seen };
  }

  // Proved able to fail by fanning out to every directory: node_modules reports its change.
  it('reports code at any depth, and never walks node_modules or a dot directory', async () => {
    const { root, seen } = await tree({ keep: '.i18n' });
    await vi.waitFor(
      () => {
        writeFileSync(join(root, 'node_modules', 'pkg', 'index.js'), String(Date.now()));
        writeFileSync(join(root, '.next', 'trace.js'), String(Date.now()));
        writeFileSync(join(root, 'src', 'deep', 'page.tsx'), String(Date.now()));
        writeFileSync(join(root, '.i18n', 'en.json'), String(Date.now()));
        expect(seen).toContain('src/deep/page.tsx');
        expect(seen).toContain('.i18n/en.json');
      },
      { timeout: EVENT, interval: 100 },
    );
    expect(seen.filter((file) => /^(node_modules|[.]next)[/]/.test(file))).toEqual([]);
  });

  // Proved able to fail by dropping the top-level sync: a directory made later is never heard.
  it('starts watching a top-level directory made after it started', async () => {
    const { root, seen } = await tree();
    mkdirSync(join(root, 'app'));
    await vi.waitFor(
      () => {
        writeFileSync(join(root, 'app', 'page.tsx'), String(Date.now()));
        expect(seen).toContain('app/page.tsx');
      },
      { timeout: EVENT, interval: 100 },
    );
  });

  // Proved able to fail without the try: the ENOSPC escaped the watch callback, uncaught.
  it('a directory it cannot watch is reported, and the rest keeps watching', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const real = fs.watch;
    const limited = vi.spyOn(fs, 'watch').mockImplementation(((path: string, ...rest: never[]) => {
      if (String(path).endsWith('blocked')) {
        throw Object.assign(new Error('ENOSPC: System limit for number of file watchers reached'), {
          code: 'ENOSPC',
        });
      }
      return (real as (...args: unknown[]) => fs.FSWatcher)(path, ...rest);
    }) as typeof fs.watch);
    syncBuiltinESMExports();
    try {
      const { root, seen } = await tree();
      mkdirSync(join(root, 'blocked'));
      await vi.waitFor(
        () => {
          writeFileSync(join(root, 'src', 'still.tsx'), String(Date.now()));
          expect(seen).toContain('src/still.tsx');
          expect(warn.mock.calls.map(([text]) => String(text))).toContain(
            '[verbaly] could not watch blocked:',
          );
        },
        { timeout: EVENT, interval: 100 },
      );
    } finally {
      limited.mockRestore();
      syncBuiltinESMExports();
      warn.mockRestore();
    }
  });

  // Proved able to fail by keeping the first watcher: the src made again never reports.
  it('watches a directory again once it is removed and made again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { root, seen } = await tree();
    rmSync(join(root, 'src'), { recursive: true, force: true });
    mkdirSync(join(root, 'src'));
    await vi.waitFor(
      () => {
        writeFileSync(join(root, 'src', 'again.tsx'), String(Date.now()));
        expect(seen).toContain('src/again.tsx');
      },
      { timeout: EVENT, interval: 100 },
    );
  });
});
