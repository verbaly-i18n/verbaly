import type { ResolvedConfig } from '@verbaly/compiler';
import { changesSince, restoreText, type Start } from '../git/changes';
import { catalogHistory, commitChanges, keyCommit } from '../git/history';
import { planTranslate, runExtract, startTranslate } from '../jobs/actions';
import { read as readJob, running } from '../jobs/jobs';
import { revision } from '../project/live';
import { buildState, health } from '../project/state';
import { approve, keepOutdated, putBack, unapprove, unkeep, writeMessage } from '../project/write';
import { badRequest } from '../util/errors';
import {
  beforeOf,
  keptBefore,
  localeOf,
  printsOf,
  segment,
  stringOf,
  strings,
  textsOf,
  type Body,
} from './body';

export interface Call {
  cfg: ResolvedConfig;
  start: Start;
  // the config on disk could not be read, so the last good one is in use
  problem?: string;
  url: URL;
  // what follows a route that ends in a slash, still encoded
  rest: string;
  body: () => Promise<Body>;
}

type Route = (call: Call) => unknown;

// the name of a git object: sha1 or sha256, whole or shortened
const SHA = /^[0-9a-f]{7,64}$/;

async function state({ cfg, problem }: Call) {
  // the mark is taken before the read: a write in between asks again instead of hiding
  const rev = await revision(cfg);
  const read = await buildState(cfg);
  if (problem) read.problems.unshift({ scope: 'verbaly.config', message: problem });
  return { ...read, rev };
}

async function pastCommit({ cfg, rest }: Call) {
  const sha = segment(rest, 'commit');
  // only the name of an object reaches git, never a revision or an option
  if (!SHA.test(sha)) throw badRequest(`"${sha}" is not the name of a commit`);
  return { changes: await commitChanges(cfg, sha) };
}

async function save({ cfg, rest, body }: Call) {
  const [first, ...others] = rest.split('/');
  const locale = segment(first, 'locale');
  const key = segment(others.join('/'), 'key');
  const { text, was, source } = await body();
  if (typeof text !== 'string') throw badRequest('body needs a "text" string');
  return writeMessage(cfg, locale, key, text, stringOf(was), stringOf(source));
}

async function restore({ cfg, start, body }: Call) {
  const { locale, key, was, undo } = await body();
  if (typeof locale !== 'string' || typeof key !== 'string') {
    throw badRequest('body needs a "locale" and a "key" string');
  }
  if (undo === undefined) return restoreText(cfg, start, locale, key, stringOf(was));
  return putBack(cfg, locale, key, beforeOf(undo), stringOf(was));
}

async function approveTexts({ cfg, body: read }: Call) {
  const body = await read();
  const locale = localeOf(body);
  // no list at all is the whole language, which is not the same as an empty one
  const keys = Array.isArray(body.keys) ? strings(body.keys) : undefined;
  if (body.undo !== true) return approve(cfg, locale, keys, textsOf(body.texts));
  if (!keys?.length) throw badRequest('undoing needs the "keys" it should put back');
  return unapprove(cfg, locale, keys, printsOf(body.byAgent));
}

async function keep({ cfg, body: read }: Call) {
  const body = await read();
  const locale = localeOf(body);
  if (body.undo !== undefined) return unkeep(cfg, locale, keptBefore(body.undo));
  const keys = strings(body.keys);
  if (!keys.length) throw badRequest('keeping needs the "keys" somebody read');
  return keepOutdated(cfg, locale, keys, textsOf(body.texts), textsOf(body.sources));
}

// none named is every language, for the bill and for the run
const orAll = (locales: string[]) => (locales.length ? locales : undefined);

// Every route in one place. One that ends in a slash takes what comes after it.
const ROUTES = new Map<string, Route>([
  ['GET /api/pulse', async ({ cfg }) => ({ rev: await revision(cfg) })],
  ['GET /api/state', state],
  ['GET /api/health', ({ cfg }) => health(cfg)],
  ['GET /api/changes', ({ cfg, start }) => changesSince(cfg, start)],
  ['GET /api/history', async ({ cfg }) => ({ commits: await catalogHistory(cfg) })],
  ['GET /api/history/', pastCommit],
  ['GET /api/commit/', ({ cfg, rest }) => keyCommit(cfg, segment(rest, 'key'))],
  ['PUT /api/message/', save],
  ['POST /api/restore', restore],
  ['POST /api/approve', approveTexts],
  ['POST /api/keep', keep],
  ['POST /api/extract', ({ cfg }) => runExtract(cfg)],
  [
    'GET /api/translate',
    ({ cfg, url }) => planTranslate(cfg, orAll(url.searchParams.getAll('locale'))),
  ],
  [
    'POST /api/translate',
    async ({ cfg, body }) => startTranslate(cfg, orAll(strings((await body()).locales))),
  ],
  // a reload loses the id, so the panel asks what is running rather than losing the bar
  ['GET /api/job', () => running()],
  ['GET /api/job/', ({ rest }) => readJob(segment(rest, 'job id'))],
]);

const API = '/api/';

export function routeOf(
  method: string | undefined,
  path: string,
): { run: Route; rest: string } | undefined {
  const cut = path.indexOf('/', API.length) + 1;
  const run = ROUTES.get(`${method} ${cut ? path.slice(0, cut) : path}`);
  return run && { run, rest: cut ? path.slice(cut) : '' };
}
