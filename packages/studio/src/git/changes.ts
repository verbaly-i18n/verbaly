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
import { configs } from '../project/live';
import { putBack, type Before, type PutResult } from '../project/write';
import { compared, hasCommit, inRepo, readBlobs } from './history';

export interface Change {
  locale: string;
  key: string;
  // '' is no text on either side, the one meaning it has everywhere else
  before: string;
  now: string;
}

export interface Changes {
  git: boolean;
  // what the texts are compared with: the last commit or, with none, the files Studio opened with
  since: 'commit' | 'start';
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

// the catalogs and the lock as Studio found them, by path: the past of a project with no commit
export type Start = ReadonlyMap<string, string>;

export function filesAtStart(cfg: ResolvedConfig): Start {
  const held = new Map<string, string>();
  for (const file of [...cfg.locales.map((locale) => catalogFile(cfg, locale)), STATE_FILE]) {
    const text = onDisk(join(cfg.root, file));
    if (text !== null) held.set(file, text);
  }
  return held;
}

// A commit only once there is one: before it, every text would read as new and go back to nothing.
async function filesBefore(
  cfg: ResolvedConfig,
  start: Start,
  files: string[],
): Promise<{ since: Changes['since']; texts: (string | null)[] }> {
  if (await hasCommit(cfg.root)) {
    return { since: 'commit', texts: await atHead(cfg.root, files) };
  }
  return { since: 'start', texts: files.map((file) => start.get(file) ?? null) };
}

// undefined is a file that does not parse, so nobody can say what a text of it was
const catalogOf = (text: string | null): Catalog | undefined =>
  text === null ? {} : parseCatalog(text);

// Parsed catalogs are compared and never lines: a key added next to another rewrites its comma.
export async function changesSince(cfg: ResolvedConfig, start: Start): Promise<Changes> {
  const paths = cfg.locales.map((locale) => catalogFile(cfg, locale));
  // a language an agent adds is in the config too, and a commit without it ships no new language
  const settings = configs(cfg);
  const [git, { since, texts }] = await Promise.all([
    inRepo(cfg.root),
    filesBefore(cfg, start, [...paths, STATE_FILE, ...settings]),
  ]);
  const changes: Change[] = [];
  const files: string[] = [];
  // with no commit yet, a first one has to add every file there is
  const toCommit = (text: string | null, was: string | null): boolean => {
    if (!git) return false;
    if (since === 'start') return text !== null;
    return text === null ? was !== null : was === null || unix(text) !== unix(was);
  };

  cfg.locales.forEach((locale, index) => {
    const was = texts[index]!;
    const text = onDisk(join(cfg.root, paths[index]!));
    if (text === null && was === null) return;
    if (toCommit(text, was)) files.push(paths[index]!);
    let now: Catalog;
    try {
      now = text === null ? {} : readCatalog(cfg, locale);
    } catch {
      // the state already says which catalog cannot be read, and no change in it can be told apart
      return;
    }
    const before = catalogOf(was);
    if (!before) return;
    changes.push(...compared(locale, before, now));
  });

  const lock = onDisk(join(cfg.root, STATE_FILE));
  if (toCommit(lock, texts[paths.length]!)) files.push(STATE_FILE);
  settings.forEach((name, at) => {
    if (toCommit(onDisk(join(cfg.root, name)), texts[paths.length + 1 + at]!)) files.push(name);
  });
  return { git, since, changes, files };
}

// One text goes back to what it is compared with, and so does what the lock knew about it then.
export async function restoreText(
  cfg: ResolvedConfig,
  start: Start,
  locale: string,
  key: string,
  was?: string,
): Promise<PutResult> {
  const { texts } = await filesBefore(cfg, start, [catalogFile(cfg, locale), STATE_FILE]);
  const [file, lock] = texts;
  const catalog = catalogOf(file!);
  // it could not be read then, so calling the text missing would be a guess that empties it
  if (!catalog)
    throw badRequest(`${locale}.json could not be read before, so it has no text to put back`);
  const text = own(catalog, key) ?? '';
  let state: State | undefined;
  try {
    state = lock ? parseState(lock) : undefined;
  } catch {
    // a lock nobody could read then knows nothing about this text
  }
  const before: Before = {
    text,
    draft: text !== '' && (state?.drafts[locale] ?? []).includes(key),
    stamp: own(state?.fingerprints[locale], key),
    approved: own(state?.approvedByAgent?.[locale], key),
  };
  return putBack(cfg, locale, key, before, was);
}
