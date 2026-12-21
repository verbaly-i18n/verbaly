import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { join, relative } from 'node:path';
import { parseCatalog, type Catalog, type ResolvedConfig } from '@verbaly/compiler';
import { own } from '../util/own';
import type { Change } from './changes';

const run = promisify(execFile);

export interface Commit {
  sha: string;
  author: string;
  date: string;
  subject: string;
}

// one field separator that no subject can contain, written as the escape and never as the byte
const FIELD = '\u001f';
const FORMAT = `--format=%H${FIELD}%an${FIELD}%aI${FIELD}%s`;

// the full sha is what git resolves without ambiguity, and seven characters is what a card shows
export function parseFullLog(stdout: string): Commit[] {
  const commits: Commit[] = [];
  for (const line of stdout.split('\n')) {
    const [sha, author, date, ...rest] = line.split(FIELD);
    // a subject holds anything but a newline, so it is the last field and is rejoined
    if (!sha || !author || !date || !rest.length) continue;
    commits.push({ sha, author, date, subject: rest.join(FIELD) });
  }
  return commits;
}

// Parsed catalogs, key by key, and never lines: '' is no text, on either side.
export function compared(locale: string, before: Catalog, now: Catalog): Change[] {
  const out: Change[] = [];
  for (const key of new Set([...Object.keys(now), ...Object.keys(before)])) {
    const then = own(before, key) ?? '';
    const today = own(now, key) ?? '';
    if (then !== today) out.push({ locale, key, before: then, now: today });
  }
  return out;
}

export interface PastCommit extends Commit {
  // the whole sha, which is what asking for its texts takes: seven characters can be ambiguous
  id: string;
  // how many texts it changed, by language
  texts: Record<string, number>;
}

const catalogFile = (cfg: ResolvedConfig, locale: string) =>
  relative(cfg.root, join(cfg.dir, `${locale}.json`)).replaceAll('\\', '/');

// a commit never changes, so what it did is read once; the oldest answers go first past this
const KEEP = 64;
const read = new Map<string, Change[]>();

// what each commit did to the catalogs, against its first parent: one git process for them all
async function changesOf(cfg: ResolvedConfig, shas: string[]): Promise<Map<string, Change[]>> {
  const out = new Map<string, Change[]>();
  const tag = (sha: string) => `${cfg.root}\n${cfg.dir}\n${cfg.locales.join(',')}\n${sha}`;
  const asked = shas.filter((sha) => {
    const held = read.get(tag(sha));
    if (held) out.set(sha, held);
    return !held;
  });
  if (!asked.length) return out;
  const files = cfg.locales.map((locale) => catalogFile(cfg, locale));
  // `./`: the project may be one folder of its repository, and a bare path starts at the top
  const requests = asked.flatMap((sha) =>
    files.flatMap((file) => [`${sha}:./${file}`, `${sha}^:./${file}`]),
  );
  const bodies: (string | null)[] = requests.map(() => null);
  // half an answer would call the rest unchanged, so nothing of it is kept
  if (!(await readBlobs(cfg.root, requests, (index, body) => (bodies[index] = body)))) return out;
  asked.forEach((sha, n) => {
    const changes: Change[] = [];
    cfg.locales.forEach((locale, l) => {
      const now = bodies[(n * files.length + l) * 2] ?? null;
      const then = bodies[(n * files.length + l) * 2 + 1] ?? null;
      if (now === null && then === null) return;
      const after = now === null ? {} : parseCatalog(now);
      const before = then === null ? {} : parseCatalog(then);
      // a file that does not parse says nothing about what its texts were
      if (after && before) changes.push(...compared(locale, before, after));
    });
    if (read.size >= KEEP) read.delete(read.keys().next().value!);
    read.set(tag(sha), changes);
    out.set(sha, changes);
  });
  return out;
}

// what "See" opens under a commit: its texts, before and after it
export async function commitChanges(cfg: ResolvedConfig, sha: string): Promise<Change[]> {
  return (await changesOf(cfg, [sha])).get(sha) ?? [];
}

// git is asked, never assumed: no repository and no git both mean there is no history to show
export async function catalogHistory(cfg: ResolvedConfig, limit = 5): Promise<PastCommit[]> {
  const dir = relative(cfg.root, cfg.dir).replaceAll('\\', '/') || '.';
  try {
    const { stdout } = await run('git', ['log', `-n${limit}`, FORMAT, '--', dir], {
      cwd: cfg.root,
      timeout: 3000,
      windowsHide: true,
    });
    const commits = parseFullLog(stdout);
    const changes = await changesOf(
      cfg,
      commits.map((commit) => commit.sha),
    );
    return commits.map((commit) => {
      const texts: Record<string, number> = Object.create(null);
      for (const { locale } of changes.get(commit.sha) ?? [])
        texts[locale] = (texts[locale] ?? 0) + 1;
      // seven characters is what a person reads, and the whole one is what git is asked with
      return { ...commit, sha: commit.sha.slice(0, 7), id: commit.sha, texts };
    });
  } catch {
    return [];
  }
}

export interface Revision {
  commit: Commit;
  now: Catalog | undefined;
  before: Catalog | undefined;
}

// blame measured 26% wrong on verbaly-web: a sibling's comma rewrites a line, a value does not
export function attribute(
  revisions: Revision[],
  owners = new Map<string, Commit>(),
): Map<string, Commit> {
  for (const { commit, now, before } of revisions) {
    if (!now || !before) continue;
    for (const key of new Set([...Object.keys(now), ...Object.keys(before)])) {
      if (!owners.has(key) && now[key] !== before[key]) owners.set(key, commit);
    }
  }
  return owners;
}

// a key can move in more than one catalog, so the answer is the newest of the per-file answers
export function mergeOwners(maps: Map<string, Commit>[]): Map<string, Commit> {
  const merged = new Map<string, Commit>();
  for (const map of maps) {
    for (const [key, commit] of map) {
      const held = merged.get(key);
      if (!held || Date.parse(commit.date) > Date.parse(held.date)) merged.set(key, commit);
    }
  }
  return merged;
}

// 40 characters, or 64 in a repository that names its objects with sha256
const BLOB = /^([0-9a-f]{40,64}) \w+ (\d+)$/;

export async function inRepo(root: string): Promise<boolean> {
  return (await ask(root, ['rev-parse', '--is-inside-work-tree'])) === 'true';
}

// a repository just made has none, and everything that reads HEAD has to know
export async function hasCommit(root: string): Promise<boolean> {
  return (await ask(root, ['rev-parse', '--verify', '--quiet', 'HEAD'])) !== '';
}

async function ask(root: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await run('git', args, { cwd: root, timeout: 3000, windowsHide: true });
    return stdout.trim();
  } catch {
    return '';
  }
}

// git cat-file --batch answers every revision in one process: a header line, then that many bytes
export function readBlobs(
  root: string,
  requests: string[],
  take: (index: number, body: string | null, blob: string) => void,
): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn('git', ['cat-file', '--batch'], { cwd: root, windowsHide: true });
    // a killed batch leaves a half map, and a half map answers "never committed" for the rest
    const stop = setTimeout(() => {
      ok = false;
      child.kill();
    }, 20000);
    let pending: Buffer = Buffer.alloc(0);
    let index = 0;
    let ok = true;
    const fail = () => {
      ok = false;
    };
    child.on('error', fail);
    child.stdin.on('error', fail);
    child.stdout.on('data', (chunk: Buffer) => {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      for (;;) {
        const end = pending.indexOf(10);
        if (end < 0) break;
        const header = pending.toString('utf8', 0, end);
        const blob = BLOB.exec(header);
        // anything but a blob header is a revision git could not resolve, which is an answer too
        if (!blob) {
          take(index++, null, '');
          pending = pending.subarray(end + 1);
          continue;
        }
        const size = Number(blob[2]);
        if (pending.length < end + size + 2) break;
        take(index++, pending.toString('utf8', end + 1, end + 1 + size), blob[1]!);
        pending = pending.subarray(end + size + 2);
      }
    });
    child.on('close', () => {
      clearTimeout(stop);
      resolve(ok);
    });
    child.stdin.end(requests.join('\n') + '\n');
  });
}

export interface KeyHistory {
  owners: Map<string, Commit>;
  committed: Set<string>;
  ok: boolean;
}

// the window a local tool is willing to read: past this, the answer is "older than what I read"
const WINDOW = 200;

async function walkFile(root: string, file: string, limit: number) {
  const { stdout } = await run('git', ['log', `-n${limit}`, FORMAT, '--', file], {
    cwd: root,
    timeout: 5000,
    windowsHide: true,
    maxBuffer: 8_000_000,
  });
  const commits = parseFullLog(stdout);
  if (!commits.length) return { owners: new Map<string, Commit>(), head: [] as string[] };

  const owners = new Map<string, Commit>();
  let head: string[] = [];
  let waiting: Catalog | undefined;
  // only two flat catalogs are ever live, and the pair shares a blob, so one entry caches it
  let last: { blob: string; flat: Catalog | undefined } | null = null;
  const parse = (body: string | null, blob: string): Catalog | undefined => {
    if (body === null) return {};
    if (last && last.blob === blob) return last.flat;
    const flat = parseCatalog(body);
    last = { blob, flat };
    return flat;
  };

  const whole = await readBlobs(
    root,
    // `./`: the project may be one folder of its repository, and a bare path starts at the top
    commits.flatMap((commit) => [`${commit.sha}:./${file}`, `${commit.sha}^:./${file}`]),
    (index, body, blob) => {
      const flat = parse(body, blob);
      if (index % 2 === 0) {
        waiting = flat;
        if (index === 0 && flat) head = Object.keys(flat);
        return;
      }
      const commit = commits[(index - 1) / 2];
      if (commit) attribute([{ commit, now: waiting, before: flat }], owners);
      waiting = undefined;
    },
  );
  if (!whole) throw new Error('[verbaly] git could not read every revision of this catalog');
  return { owners, head };
}

// The whole map at once, because a per-key query costs a git process and every row has a menu.
export async function catalogKeyHistory(cfg: ResolvedConfig, limit = WINDOW): Promise<KeyHistory> {
  const maps: Map<string, Commit>[] = [];
  const committed = new Set<string>();
  let ok = false;
  for (const locale of cfg.locales) {
    const file = relative(cfg.root, join(cfg.dir, `${locale}.json`)).replaceAll('\\', '/');
    try {
      const walked = await walkFile(cfg.root, file, limit);
      maps.push(walked.owners);
      for (const key of walked.head) committed.add(key);
      ok = true;
    } catch {
      // one unreadable locale is not the end of the walk: the others still answer for their keys
    }
  }
  return { owners: mergeOwners(maps), committed, ok };
}

export interface KeyCommit {
  key: string;
  commit: Commit | null;
  reason?: 'nogit' | 'uncommitted' | 'older';
}

const walked = new Map<string, { head: string; history: KeyHistory }>();

const headSha = (root: string): Promise<string> => ask(root, ['rev-parse', 'HEAD']);

// HEAD moving is the only thing that can change an answer, so it is what invalidates the walk
async function keyHistory(cfg: ResolvedConfig): Promise<KeyHistory> {
  const head = await headSha(cfg.root);
  const held = walked.get(cfg.root);
  if (held && held.head === head) return held.history;
  const history = await catalogKeyHistory(cfg);
  walked.set(cfg.root, { head, history });
  return history;
}

export async function keyCommit(cfg: ResolvedConfig, key: string): Promise<KeyCommit> {
  const history = await keyHistory(cfg);
  // git log fails in a repository with no commit too, and that one is there
  if (!history.ok) {
    return { key, commit: null, reason: (await inRepo(cfg.root)) ? 'uncommitted' : 'nogit' };
  }
  const commit = history.owners.get(key);
  // seven characters is what a person reads and pastes, and the walk needed the full one
  if (commit) return { key, commit: { ...commit, sha: commit.sha.slice(0, 7) } };
  return { key, commit: null, reason: history.committed.has(key) ? 'older' : 'uncommitted' };
}
