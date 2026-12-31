import {
  LOCALE_STORAGE_KEY,
  localeDirection,
  localeFromPath,
  localePath,
  persistLocale,
  resolveRequestLocale,
  stripLocalePath,
  type Routing,
  type Verbaly,
} from 'verbaly';

// derived from core's localStorage key: one identity per user across channels
export const LOCALE_COOKIE: string = LOCALE_STORAGE_KEY;
const LANG_PLACEHOLDER = '%verbaly.lang%';
const DIR_PLACEHOLDER = '%verbaly.dir%';

// structural subset of @sveltejs/kit: no runtime or type dependency on kit
interface HandleEvent {
  request: Request;
  url: URL;
  cookies: { get(name: string): string | undefined };
  locals: { verbalyLocale?: string };
}
interface ResolveOptions {
  transformPageChunk?(input: { html: string; done: boolean }): string | undefined;
}
interface HandleInput {
  event: HandleEvent;
  resolve(event: HandleEvent, opts?: ResolveOptions): Response | Promise<Response>;
}

export interface VerbalyHandleOptions {
  locales: string[];
  fallback?: string;
  cookie?: string | false;
  routing?: Routing;
  base?: string;
}

// where Kit's own script starts from, in the page: with no script there, nothing reads a language
const KIT_START = '/immutable/entry/start.';

// the page's language along with that script, instead of once it has arrived and asked for it
function announce(html: string, locale: string): string {
  const files = (globalThis as Record<symbol, Record<string, string[]> | undefined>)[
    Symbol.for('verbaly.files')
  ];
  const at = files && Object.hasOwn(files, locale) ? html.indexOf(KIT_START) : -1;
  if (at < 0) return html;
  const from = Math.max(html.lastIndexOf('"', at), html.lastIndexOf("'", at)) + 1;
  const folder = `${html.slice(from, at)}/immutable/chunks/`;
  // a security policy that names each script holds a preload to the same nonce
  const nonce = /\snonce="[^"]{1,200}"/.exec(html)?.[0] ?? '';
  const links = files![locale]!.map(
    (file) => `<link rel="modulepreload" href="${folder}${file}"${nonce}>`,
  );
  return html.replace('</head>', () => `${links.join('')}</head>`);
}

// server hook: sets event.locals.verbalyLocale, fills %verbaly.lang% and opens the front door
export function verbalyHandle(options: VerbalyHandleOptions) {
  const { locales, cookie = LOCALE_COOKIE } = options;
  if (!Array.isArray(locales) || locales.length === 0) {
    throw new Error(
      "[verbaly] verbalyHandle needs `locales`: pass the `locales` export from 'verbaly/app' " +
        '(requires @verbaly/vite ≥0.16) or list them yourself: verbalyHandle({ locales: [...] })',
    );
  }
  const fallback = options.fallback ?? locales[0]!;

  // under prefix-all every page names its language: / sends each visitor to theirs, and only /
  const homeBehind = (event: HandleEvent, locale: string): string | undefined => {
    if (options.routing !== 'prefix-all' || !/^(GET|HEAD)$/.test(event.request.method)) return;
    const { base } = options;
    const path = event.url.pathname;
    if (localeFromPath({ supported: locales, path, base })) return;
    const address = { supported: locales, routing: 'prefix-all', base } as const;
    const at = (page: string): string =>
      localePath(locale, { ...address, path: page, trailingSlash: 'never' });
    // a copy of the url: SvelteKit throws on url.search while it prerenders
    return at(path) === at('/') ? at('/') + new URL(event.url).search : undefined;
  };

  return ({ event, resolve }: HandleInput): Response | Promise<Response> => {
    const resolved = resolveRequestLocale({
      supported: locales,
      path: event.url.pathname,
      routing: options.routing,
      base: options.base,
      cookie: cookie ? event.cookies.get(cookie) : undefined,
      header: event.request.headers.get('accept-language'),
      fallback,
    });

    const home = homeBehind(event, resolved);
    if (home) return new Response(null, { status: 307, headers: { location: home } });

    event.locals.verbalyLocale = resolved;
    return resolve(event, {
      transformPageChunk: ({ html }) =>
        announce(html, resolved)
          .replaceAll(LANG_PLACEHOLDER, resolved)
          .replaceAll(DIR_PLACEHOLDER, localeDirection(resolved)),
    });
  };
}

export interface VerbalyRerouteOptions {
  locales: string[];
  base?: string;
}

// universal hook (hooks.ts, never hooks.server.ts): /es/docs routes as /docs, one route tree
export function verbalyReroute(options: VerbalyRerouteOptions) {
  const { locales } = options;
  if (!Array.isArray(locales) || locales.length === 0) {
    throw new Error(
      "[verbaly] verbalyReroute needs `locales`: pass the `locales` export from 'verbaly/app'",
    );
  }
  return ({ url }: { url: URL }): string =>
    stripLocalePath({ supported: locales, path: url.pathname, base: options.base });
}

export interface VerbalyNavigateOptions {
  locales: string[];
  routing: Routing;
  fallback?: string;
  base?: string;
}

// structural subset of kit's OnNavigate
interface NavigationLike {
  from: { url: URL } | null;
  to: { url: URL } | null;
}

// for onNavigate in the root layout: a link to /es reads in Spanish, with the page kept alive
export function verbalyNavigate(options: VerbalyNavigateOptions) {
  const { locales, routing, base } = options;
  if (!Array.isArray(locales) || locales.length === 0) {
    throw new Error(
      "[verbaly] verbalyNavigate needs `locales`: pass the `locales` export from 'verbaly/app'",
    );
  }
  const bare = routing === 'prefix-except-source' ? (options.fallback ?? locales[0]!) : undefined;
  const languageOf = (url: URL): string | undefined =>
    localeFromPath({ supported: locales, path: url.pathname, base }) ?? bare;
  let heading: string | undefined;

  return async ({ from, to }: NavigationLike): Promise<(() => void) | undefined> => {
    if (routing === 'no-prefix' || !to) return;
    const next = (heading = languageOf(to.url));
    const instance = pageInstance();
    // only when the address changes language: any other link keeps what the page shows
    if (!instance || !next || (from && next === languageOf(from.url))) return;
    // its texts first, and the switch along with the page: the one being left never changes
    await instance.loadLocale(next).catch(() => {});
    return () => {
      // another link was followed meanwhile, and its language is the one on screen
      if (heading !== next) return;
      instance.setLocale(next);
      persistLocale(next, false);
    };
  };
}

// what provideVerbaly put on the page
function pageInstance(): Verbaly | undefined {
  const page = globalThis as Record<symbol, Verbaly[] | undefined>;
  return page[Symbol.for('verbaly.page')]?.[0];
}

// switchLocale moved to core in 0.18.0 (shared with @verbaly/nuxt): same API, re-exported
export { switchLocale } from 'verbaly';
export type { SwitchLocaleOptions } from 'verbaly';
