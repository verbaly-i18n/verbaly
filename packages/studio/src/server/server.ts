import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { ResolvedConfig } from '@verbaly/compiler';
import { filesAtStart, type Start } from '../git/changes';
import { liveProject } from '../project/live';
import { readAsset, uiBuilt } from './assets';
import { readJson } from './body';
import { guardRequest, hostAllowed, newToken, tokenMatches } from './guard';
import { routeOf } from './routes';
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

function send(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(JSON.stringify(body));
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

      const route = routeOf(req.method, url.pathname);
      // an agent may have added a language since the last request
      if (api) await project.sync();
      if (!route) {
        send(res, 404, { error: `[verbaly] no route for ${req.method} ${url.pathname}` });
        return;
      }
      const { cfg, problem } = project;
      const body = () => readJson(req);
      send(res, 200, await route.run({ cfg, start, problem, url, rest: route.rest, body }));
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
