import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ResolvedConfig } from '@verbaly/compiler';
import { changesSince, filesAtStart, restoreText, type Start } from '../git/changes';
import { liveProject, revision } from '../project/live';
import {
  approve,
  keepOutdated,
  putBack,
  unapprove,
  unkeep,
  writeMessage,
  type Before,
  type KeptBefore,
} from '../project/write';
import { buildState, health } from '../project/state';
import { planTranslate, runExtract, startTranslate } from '../jobs/actions';
import { read as readJob, running } from '../jobs/jobs';
import { catalogHistory, commitChanges, keyCommit } from '../git/history';
import { readAsset, uiBuilt } from './assets';
import { guardRequest, hostAllowed, newToken, tokenMatches } from './guard';
import { HttpError, badRequest, scrub } from '../util/errors';

export interface StudioServer {
  server: Server;
  port: number;
  token: string;
  url: string;
  // opens the same page once and has no key in it: other users can read a command's arguments
  openUrl: string;
  close: () => Promise<void>;
}

export interface StartOptions {
  port?: number;
  token?: string;
  // how to read the config again when it changes; without it, the one handed in is the one used
  reload?: () => Promise<ResolvedConfig>;
}

const DEFAULT_PORT = 4747;
const OPEN = '/open/';
const MAX_BODY = 1_000_000;

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new HttpError(413, 'request body too large');
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw badRequest('body is not valid JSON');
  }
  // null and an array both pass typeof 'object', and reading .text off them is a 500
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw badRequest('body must be a JSON object');
  }
  return parsed as Record<string, unknown>;
}

function segment(raw: string | undefined, what: string): string {
  let value: string;
  try {
    value = decodeURIComponent(raw ?? '');
  } catch {
    throw badRequest(`the ${what} in the url is not valid percent-encoding`);
  }
  if (!value) throw badRequest(`the url is missing a ${what}`);
  return value;
}

// two fingerprints with a dot between them: nothing else is ever a stamp in the lock
const STAMP = /^[\w-]{8}[.][\w-]{8}$/;
// and one alone is the text an agent approved
const PRINT = /^[\w-]{8}$/;
// the name of a git object: sha1 or sha256, whole or shortened
const SHA = /^[0-9a-f]{7,64}$/;

// the approvals of an agent an undo hands back: anything that is not one is left out
function printsOf(value: unknown): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  for (const [key, print] of Object.entries(textsOf(value) ?? {})) {
    if (PRINT.test(print)) out[key] = print;
  }
  return out;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((k): k is string => typeof k === 'string') : [];
}

// what a keep answered, handed back: anything else would write the lock by hand
function keptBefore(value: unknown): KeptBefore {
  const { stamps, drafts, approved } = (value ?? {}) as Partial<Record<keyof KeptBefore, unknown>>;
  const entries = typeof stamps === 'object' && stamps !== null ? Object.entries(stamps) : [];
  if (!entries.length || !entries.every(([, s]) => typeof s === 'string' && STAMP.test(s))) {
    throw badRequest('undoing needs the "undo" that keeping answered');
  }
  return {
    stamps: stamps as Record<string, string>,
    drafts: strings(drafts),
    approved: printsOf(approved),
  };
}

// the texts the panel showed, by key: anything that is not a text is a caller that sent none
function textsOf(value: unknown): Record<string, string> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const out: Record<string, string> = Object.create(null);
  for (const [key, text] of Object.entries(value)) if (typeof text === 'string') out[key] = text;
  return out;
}

// what a write answered in `undo`, handed back: a stamp that is not one never reaches the lock
function beforeOf(value: unknown): Before {
  const { text, draft, stamp, approved } = (value ?? {}) as Partial<Record<keyof Before, unknown>>;
  const fits = (print: unknown, shape: RegExp): print is string | undefined =>
    print === undefined || (typeof print === 'string' && shape.test(print));
  const fine = typeof text === 'string' && typeof draft === 'boolean';
  if (!fine || !fits(stamp, STAMP) || !fits(approved, PRINT)) {
    throw badRequest('undoing needs the "undo" that the write answered');
  }
  return { text, draft, stamp, approved };
}

// One page, JSON on every route: a framework would only add a dependency to a local tool.
function createStudioApp(
  first: ResolvedConfig,
  port: number,
  token: string,
  start: Start,
  reload?: () => Promise<ResolvedConfig>,
) {
  const project = liveProject(first, reload);
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // The url is built inside the try: `GET //` throws, and out here that would kill the process.
    try {
      let url: URL;
      try {
        url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
      } catch {
        throw badRequest('the request target is not a valid url');
      }

      const api = url.pathname.startsWith('/api/');
      const verdict = guardRequest({ host: req.headers.host, origin: req.headers.origin }, url, {
        port,
        token,
      });
      // the panel files are the published npm package: only the project data needs a token
      if (!verdict.ok && (api || verdict.status !== 401)) {
        send(res, verdict.status, { error: verdict.reason });
        return;
      }

      if (!api && req.method === 'GET') {
        const asset = readAsset(url.pathname);
        if (asset) {
          res.writeHead(200, { 'content-type': asset.type, 'cache-control': 'no-store' });
          res.end(asset.body);
          return;
        }
        if (url.pathname === '/' && !uiBuilt()) {
          throw new HttpError(500, 'the panel is not in this install, so only /api/* answers here');
        }
      }

      // an agent may have added a language since the last request
      if (api) await project.sync();
      const cfg = project.cfg;

      if (req.method === 'GET' && url.pathname === '/api/pulse') {
        send(res, 200, { rev: await revision(cfg) });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/state') {
        // the mark is taken before the read: a write in between asks again instead of hiding
        const rev = await revision(cfg);
        const state = await buildState(cfg);
        if (project.problem) {
          state.problems.unshift({ scope: 'verbaly.config', message: project.problem });
        }
        send(res, 200, { ...state, rev });
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/changes') {
        send(res, 200, await changesSince(cfg, start));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/history') {
        send(res, 200, { commits: await catalogHistory(cfg) });
        return;
      }
      if (req.method === 'GET' && url.pathname.startsWith('/api/history/')) {
        const sha = segment(url.pathname.slice('/api/history/'.length), 'commit');
        // only the name of an object reaches git, never a revision or an option
        if (!SHA.test(sha)) throw badRequest(`"${sha}" is not the name of a commit`);
        send(res, 200, { changes: await commitChanges(cfg, sha) });
        return;
      }
      if (req.method === 'GET' && url.pathname.startsWith('/api/commit/')) {
        const key = segment(url.pathname.slice('/api/commit/'.length), 'key');
        send(res, 200, await keyCommit(cfg, key));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/health') {
        send(res, 200, await health(cfg));
        return;
      }
      if (req.method === 'PUT' && url.pathname.startsWith('/api/message/')) {
        const rest = url.pathname.slice('/api/message/'.length).split('/');
        const locale = segment(rest[0], 'locale');
        const key = segment(rest.slice(1).join('/'), 'key');
        const body = await readJson(req);
        if (typeof body.text !== 'string') throw badRequest('body needs a "text" string');
        const was = typeof body.was === 'string' ? body.was : undefined;
        const from = typeof body.source === 'string' ? body.source : undefined;
        send(res, 200, await writeMessage(cfg, locale, key, body.text, was, from));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/restore') {
        const { locale, key, was, undo } = await readJson(req);
        if (typeof locale !== 'string' || typeof key !== 'string') {
          throw badRequest('body needs a "locale" and a "key" string');
        }
        const read = typeof was === 'string' ? was : undefined;
        send(
          res,
          200,
          undo === undefined
            ? await restoreText(cfg, start, locale, key, read)
            : putBack(cfg, locale, key, beforeOf(undo), read),
        );
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/approve') {
        const body = await readJson(req);
        if (typeof body.locale !== 'string') throw badRequest('body needs a "locale" string');
        const keys = Array.isArray(body.keys)
          ? body.keys.filter((k): k is string => typeof k === 'string')
          : undefined;
        if (body.undo === true) {
          if (!keys?.length) throw badRequest('undoing needs the "keys" it should put back');
          send(res, 200, unapprove(cfg, body.locale, keys, printsOf(body.byAgent)));
          return;
        }
        send(res, 200, approve(cfg, body.locale, keys, textsOf(body.texts)));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/keep') {
        const body = await readJson(req);
        if (typeof body.locale !== 'string') throw badRequest('body needs a "locale" string');
        if (body.undo !== undefined) {
          send(res, 200, unkeep(cfg, body.locale, keptBefore(body.undo)));
          return;
        }
        const keys = strings(body.keys);
        if (!keys.length) throw badRequest('keeping needs the "keys" somebody read');
        const [texts, sources] = [textsOf(body.texts), textsOf(body.sources)];
        send(res, 200, await keepOutdated(cfg, body.locale, keys, texts, sources));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/extract') {
        send(res, 200, await runExtract(cfg));
        return;
      }
      if (req.method === 'GET' && url.pathname === '/api/translate') {
        const locales = url.searchParams.getAll('locale');
        send(res, 200, await planTranslate(cfg, locales.length ? locales : undefined));
        return;
      }
      if (req.method === 'POST' && url.pathname === '/api/translate') {
        const body = await readJson(req);
        const locales = Array.isArray(body.locales)
          ? body.locales.filter((l): l is string => typeof l === 'string')
          : undefined;
        send(res, 200, await startTranslate(cfg, locales?.length ? locales : undefined));
        return;
      }
      // a reload loses the id, so the panel asks what is running rather than losing the bar
      if (req.method === 'GET' && url.pathname === '/api/job') {
        send(res, 200, running());
        return;
      }
      if (req.method === 'GET' && url.pathname.startsWith('/api/job/')) {
        send(res, 200, readJob(segment(url.pathname.slice('/api/job/'.length), 'job id')));
        return;
      }

      send(res, 404, { error: `[verbaly] no route for ${req.method} ${url.pathname}` });
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 500;
      const more = error instanceof HttpError ? error.more : {};
      send(res, status, { ...more, error: scrub(error, project.cfg.root) });
    }
  };
}

// A busy port climbs instead of failing: this is a local tool, not a service on a fixed address.
function listen(server: Server, port: number, attemptsLeft: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE' && attemptsLeft > 0) {
        server.removeListener('error', onError);
        resolve(listen(server, port + 1, attemptsLeft - 1));
        return;
      }
      reject(error);
    };
    server.once('error', onError);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', onError);
      // port 0 asks the system to pick, so the bound address is the only place the answer is
      const bound = server.address() as AddressInfo | string | null;
      resolve(typeof bound === 'object' && bound !== null ? bound.port : port);
    });
  });
}

export async function startStudio(
  cfg: ResolvedConfig,
  options: StartOptions = {},
): Promise<StudioServer> {
  const token = options.token ?? newToken();
  const once = newToken();
  // read before anything can write: it is the past of a project with no commit
  const start = filesAtStart(cfg);
  let opened = false;
  const server = createServer();
  // The handler is attached before listen so no request can arrive without one.
  let port = options.port ?? DEFAULT_PORT;
  let app: ReturnType<typeof createStudioApp> | undefined;
  server.on('request', (req, res) => {
    const key = req.url?.startsWith(OPEN) ? req.url.slice(OPEN.length) : null;
    if (!opened && tokenMatches(key, once) && hostAllowed(req.headers.host, port)) {
      opened = true;
      res.writeHead(302, { location: `/?t=${token}`, 'cache-control': 'no-store' });
      res.end();
      return;
    }
    // made once, on the port it really got: what it knows of the project outlives a request
    app ??= createStudioApp(cfg, port, token, start, options.reload);
    void app(req, res);
  });
  port = await listen(server, port, 20);

  return {
    server,
    port,
    token,
    url: `http://127.0.0.1:${port}/?t=${token}`,
    openUrl: `http://127.0.0.1:${port}${OPEN}${once}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}
