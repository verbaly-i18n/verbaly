import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { STATE_FILE, type ResolvedConfig } from '@verbaly/compiler';
import { scrub } from '../util/errors';

const run = promisify(execFile);

function mark(path: string): string {
  try {
    const { mtimeMs, size } = statSync(path);
    return `${mtimeMs}:${size}`;
  } catch {
    return '-';
  }
}

function list(dir: string, keep: (name: string) => boolean): string[] {
  try {
    return readdirSync(dir).filter(keep).sort();
  } catch {
    return [];
  }
}

const catalogs = (cfg: ResolvedConfig) => list(cfg.dir, (name) => name.endsWith('.json'));
// the config files at the root, by name: what a reload reads and what a commit of it adds
export const configs = (cfg: ResolvedConfig) =>
  list(cfg.root, (name) => name.startsWith('verbaly.config.'));

// a git that did not answer, or a repository not made yet, is asked about again after this long
const AGAIN = 10_000;

// where git keeps HEAD: asked once per project, and '' when there is no repository
const gitDirs = new Map<string, Promise<string>>();
function gitDir(root: string): Promise<string> {
  let found = gitDirs.get(root);
  if (!found) {
    found = run('git', ['rev-parse', '--absolute-git-dir'], {
      cwd: root,
      timeout: 3000,
      windowsHide: true,
    }).then(
      ({ stdout }) => stdout.trim(),
      () => '',
    );
    gitDirs.set(root, found);
    void found.then((dir) => {
      if (!dir) setTimeout(() => gitDirs.delete(root), AGAIN).unref();
    });
  }
  return found;
}

// what the panel asks once a second: stat calls and nothing read, so a quiet project costs nothing
export async function revision(cfg: ResolvedConfig): Promise<string> {
  const git = await gitDir(cfg.root);
  const files = [
    ...catalogs(cfg).map((name) => join(cfg.dir, name)),
    ...configs(cfg).map((name) => join(cfg.root, name)),
    join(cfg.root, STATE_FILE),
    // a commit moves what "since your last commit" means, and the log of HEAD grows with each one
    ...(git ? [join(git, 'HEAD'), join(git, 'logs', 'HEAD')] : []),
  ];
  // a language read from the config is a change too, though no file moved after it
  const hash = createHash('sha256').update(cfg.locales.join('\n'));
  for (const file of files) hash.update(`${file}\n${mark(file)}\n`);
  return hash.digest('base64url').slice(0, 16);
}

// the config and the names of the catalogs: either one can bring a language Studio did not know
function shapeOf(cfg: ResolvedConfig): string {
  const read = configs(cfg).map((name) => `${name} ${mark(join(cfg.root, name))}`);
  return [...read, ...catalogs(cfg)].join('\n');
}

export interface LiveProject {
  readonly cfg: ResolvedConfig;
  // the config broke while Studio was open: the last one that read stays in use
  readonly problem: string | undefined;
  sync(): Promise<void>;
}

// An agent that adds a language edits the config: Studio reads it again instead of asking you to.
export function liveProject(
  first: ResolvedConfig,
  reload?: () => Promise<ResolvedConfig>,
): LiveProject {
  let cfg = first;
  let seen = shapeOf(first);
  let problem: string | undefined;
  let reading: Promise<void> | undefined;

  async function read(again: () => Promise<ResolvedConfig>): Promise<void> {
    try {
      cfg = await again();
      problem = undefined;
    } catch (error) {
      problem = scrub(error, cfg.root);
    }
  }

  return {
    get cfg() {
      return cfg;
    },
    get problem() {
      return problem;
    },
    async sync() {
      if (!reload) return;
      // a request that comes while it is read waits for it, or it would answer with the old one
      while (reading) await reading;
      const shape = shapeOf(cfg);
      if (shape === seen) return;
      // marked before the read: what is saved during it is another shape, for the next request
      seen = shape;
      reading = read(reload).finally(() => (reading = undefined));
      await reading;
    },
  };
}
