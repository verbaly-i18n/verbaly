import { existsSync, lstatSync, readdirSync, watch, type FSWatcher } from 'node:fs';
import { join } from 'node:path';
import type { ResolvedConfig } from '../config/config';
import { SOURCE_FILE_RE, topFolders } from '../config/config';
import { reportOutsideInclude } from '../scan/scope';
import { relativePath, slashed } from '../util/path';

// macOS alone: one Windows watcher has one small buffer, and .git or .next fills it for the code
const NATIVE_TREE = process.platform === 'darwin';

export interface TreeOptions {
  keep?: string;
  // the project's patterns: a dot folder they name at the top holds code and is watched
  include?: readonly string[];
  native?: boolean;
  persistent?: boolean;
}

// every change under root, named from root, or null where a burst lost the names: read it all again
export function watchTree(
  root: string,
  options: TreeOptions,
  onFile: (file: string | null) => void,
): () => void {
  // by top-level name, '' being the root itself
  const watchers = new Map<string, FSWatcher>();
  const keep = new Set([options.keep, ...namedDotFolders(options.include ?? [])]);
  const close = (name: string): void => {
    watchers.get(name)?.close();
    watchers.delete(name);
  };
  const open = (
    name: string,
    recursive: boolean,
    listener: (event: string, file: string | null) => void,
  ): void => {
    const watcher = watch(
      join(root, name),
      { recursive, persistent: options.persistent ?? true },
      listener,
    );
    // an error nobody listens to ends the process, and a quiet stop would end the watching
    watcher.on('error', (error) => {
      // the directory was made again and has its own watcher: this is the old one, late
      if (watchers.get(name) !== watcher) return;
      close(name);
      // Windows reports a removed directory as an error, with the code it held
      if (!existsSync(join(root, name))) onFile(null);
      else console.warn(`[verbaly] stopped watching ${name || 'the project'}:`, error);
    });
    watchers.set(name, watcher);
  };

  if (options.native ?? NATIVE_TREE) {
    open('', true, (_event, file) => {
      if (file !== '') onFile(file);
    });
  } else {
    // the top level by hand: node_modules alone can use up the inotify limit
    const sync = (name: string): void => {
      // the root hears of a directory only when it is made, removed or moved: reopen, never reuse
      close(name);
      if (!keep.has(name) && (name === 'node_modules' || name.startsWith('.'))) return;
      try {
        // lstat: a linked directory is not walked, the same as at startup and as native watching
        if (!lstatSync(join(root, name)).isDirectory()) return;
        open(name, true, (_event, file) => {
          if (file !== '') onFile(file === null ? null : `${name}/${file}`);
        });
      } catch (error) {
        // a throw in a watch callback ends the process: say a watch limit, not a vanished dir
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          console.warn(`[verbaly] could not watch ${name}:`, error);
        }
      }
    };
    const syncAll = (): void => {
      for (const entry of readdirSync(root, { withFileTypes: true })) {
        if (entry.isDirectory()) sync(entry.name);
      }
    };
    open('', false, (event, file) => {
      if (file === '') return;
      if (file === null) {
        // a directory made in the burst was never named; a root that is gone reports it by itself
        if (existsSync(root)) syncAll();
        onFile(null);
        return;
      }
      // a change is the same directory touched, and reopening it would walk the whole tree again
      const held = watchers.has(file);
      if (event === 'rename') sync(file);
      // a directory comes and goes whole: what it held by the time it is watched is never named
      onFile(event === 'rename' && (held || watchers.has(file)) ? null : file);
    });
    syncAll();
  }
  return () => {
    for (const name of [...watchers.keys()]) close(name);
  };
}

// the top-level dot folders a pattern names, as in .vitepress/**: the only ones that hold code
function namedDotFolders(patterns: readonly string[]): string[] {
  return topFolders(patterns).filter((name) => name.startsWith('.'));
}

export interface WatchProjectOptions {
  debounce?: number;
}

// source files only: extract's own catalog/dts writes must never retrigger a run
export function watchProject(
  cfg: ResolvedConfig,
  run: () => Promise<void>,
  options: WatchProjectOptions = {},
): () => void {
  const catalogDir = relativePath(cfg.root, cfg.dir);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let queued = false;

  async function refresh(): Promise<void> {
    if (running) {
      queued = true;
      return;
    }
    running = true;
    try {
      await run();
    } catch (error) {
      console.warn('[verbaly] watch run failed:', error);
    } finally {
      running = false;
      if (queued) {
        queued = false;
        schedule();
      }
    }
  }

  function schedule(): void {
    clearTimeout(timer);
    timer = setTimeout(() => void refresh(), options.debounce ?? 150);
  }

  const close = watchTree(cfg.root, { include: cfg.include }, (filename) => {
    if (filename === null) {
      schedule();
      return;
    }
    const file = slashed(filename);
    if (file.includes('node_modules/') || file.endsWith('.d.ts')) return;
    if (catalogDir && file.startsWith(`${catalogDir}/`)) return;
    if (!SOURCE_FILE_RE.test(file)) return;
    void reportOutsideInclude(cfg, join(cfg.root, file));
    schedule();
  });

  return (): void => {
    clearTimeout(timer);
    close();
  };
}
