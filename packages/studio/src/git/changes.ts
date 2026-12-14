import { readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import {
  parseCatalog,
  parseState,
  readCatalog,
  STATE_FILE,
  type Catalog,
  type ResolvedConfig,
  type State,
} from '@verbaly/compiler';
import { badRequest } from '../util/errors';
import { own } from '../util/own';
import { putBack, type Before, type PutResult } from '../project/write';
import { inRepo, readBlobs } from './history';

export interface Change {
  locale: string;
  key: string;
  // '' is no text on either side, the one meaning it has everywhere else
  before: string;
  now: string;
}

export interface Changes {
  git: boolean;
  changes: Change[];
  // what a commit of this has to add, named from the project's root
  files: string[];
}

const unix = (text: string) => text.replaceAll('\r\n', '\n');

function onDisk(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

// the files as the last commit has them; null is a file the commit does not hold
async function atHead(root: string, files: string[]): Promise<(string | null)[]> {
  const out: (string | null)[] = files.map(() => null);
  // `./` is what makes git read the path from the project and not from the top of its repository
  const requests = files.map((file) => `HEAD:./${file}`);
  if (!(await readBlobs(root, requests, (index, body) => (out[index] = body)))) {
    throw new Error('[verbaly] git could not read your last commit');
  }
  return out;
}

const catalogFile = (cfg: ResolvedConfig, locale: string) =>
  relative(cfg.root, join(cfg.dir, `${locale}.json`)).replaceAll('\\', '/');

// Parsed catalogs are compared and never lines: a key added next to another rewrites its comma.
export async function changesSinceCommit(cfg: ResolvedConfig): Promise<Changes> {
  if (!(await inRepo(cfg.root))) return { git: false, changes: [], files: [] };
  const paths = cfg.locales.map((locale) => catalogFile(cfg, locale));
  const head = await atHead(cfg.root, [...paths, STATE_FILE]);
  const changes: Change[] = [];
  const files: string[] = [];

  cfg.locales.forEach((locale, index) => {
    const was = head[index]!;
    const text = onDisk(join(cfg.root, paths[index]!));
    if (text === null && was === null) return;
    if (text === null || was === null || unix(text) !== unix(was)) files.push(paths[index]!);
    let now: Catalog;
    try {
      now = text === null ? {} : readCatalog(cfg, locale);
    } catch {
      // the state already says which catalog cannot be read, and no change in it can be told apart
      return;
    }
    const before = (was === null ? {} : parseCatalog(was)) ?? {};
    for (const key of new Set([...Object.keys(now), ...Object.keys(before)])) {
      const then = own(before, key) ?? '';
      const today = own(now, key) ?? '';
      if (then !== today) changes.push({ locale, key, before: then, now: today });
    }
  });

  const lock = onDisk(join(cfg.root, STATE_FILE));
  const lockThen = head.at(-1)!;
  if (lock === null ? lockThen !== null : lockThen === null || unix(lock) !== unix(lockThen)) {
    files.push(STATE_FILE);
  }
  return { git: true, changes, files };
}

// One text goes back to the one of the last commit, and so does what that commit knew about it.
export async function restoreFromCommit(
  cfg: ResolvedConfig,
  locale: string,
  key: string,
  was?: string,
): Promise<PutResult> {
  if (!(await inRepo(cfg.root))) throw badRequest('there is no git repository to read it from');
  const [catalog, lock] = await atHead(cfg.root, [catalogFile(cfg, locale), STATE_FILE]);
  const text = own((catalog && parseCatalog(catalog)) || {}, key) ?? '';
  let state: State | undefined;
  try {
    state = lock ? parseState(lock) : undefined;
  } catch {
    // a lock nobody could read when it was committed knows nothing about this text
  }
  const before: Before = {
    text,
    draft: text !== '' && (state?.drafts[locale] ?? []).includes(key),
    stamp: own(state?.fingerprints[locale], key),
    approved: own(state?.approvedByAgent?.[locale], key),
  };
  return putBack(cfg, locale, key, before, was);
}
