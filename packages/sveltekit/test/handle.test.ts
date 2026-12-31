// default node environment: the server-side surface (no DOM)

// kit 3 moved the hook types to /hooks with the same shape, and the shape is what is asserted
import type { Handle, Reroute } from '@sveltejs/kit/hooks';
import type { onNavigate } from '$app/navigation';
import { createVerbaly } from 'verbaly';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  switchLocale,
  verbalyHandle,
  verbalyNavigate,
  verbalyReroute,
  LOCALE_COOKIE,
} from '../src/index';

const LOCALES = ['en', 'es', 'pt'];

interface MockEvent {
  request: Request;
  url: URL;
  cookies: { get(name: string): string | undefined };
  locals: { verbalyLocale?: string };
}

function makeEvent(
  headers: Record<string, string> = {},
  cookies: Record<string, string> = {},
  path = '/',
): MockEvent {
  const url = new URL(path, 'http://localhost');
  return {
    request: new Request(url, { headers }),
    url,
    cookies: { get: (name) => cookies[name] },
    locals: {},
  };
}

interface ResolveCapture {
  transformPageChunk?(input: { html: string; done: boolean }): string | undefined;
}

async function run(
  handle: ReturnType<typeof verbalyHandle>,
  event: MockEvent,
): Promise<{ opts: ResolveCapture | undefined; response: Response }> {
  let opts: ResolveCapture | undefined;
  const response = await handle({
    event,
    resolve: (_event, resolveOpts) => {
      opts = resolveOpts;
      return new Response('ok');
    },
  });
  return { opts, response };
}

describe('verbalyHandle', () => {
  it('negotiates the locale from Accept-Language', async () => {
    const event = makeEvent({ 'accept-language': 'es-PE,en;q=0.8' });
    await run(verbalyHandle({ locales: LOCALES }), event);
    expect(event.locals.verbalyLocale).toBe('es');
  });

  it('prefers the cookie over the header', async () => {
    const event = makeEvent({ 'accept-language': 'en' }, { [LOCALE_COOKIE]: 'pt' });
    await run(verbalyHandle({ locales: LOCALES }), event);
    expect(event.locals.verbalyLocale).toBe('pt');
  });

  it('narrows a regional cookie value', async () => {
    const event = makeEvent({}, { [LOCALE_COOKIE]: 'es-PE' });
    await run(verbalyHandle({ locales: LOCALES }), event);
    expect(event.locals.verbalyLocale).toBe('es');
  });

  it('ignores an unsupported cookie and falls back to the header', async () => {
    const event = makeEvent({ 'accept-language': 'pt-BR' }, { [LOCALE_COOKIE]: 'fr' });
    await run(verbalyHandle({ locales: LOCALES }), event);
    expect(event.locals.verbalyLocale).toBe('pt');
  });

  it('skips the cookie when cookie is false', async () => {
    const event = makeEvent({ 'accept-language': 'es' }, { [LOCALE_COOKIE]: 'pt' });
    await run(verbalyHandle({ locales: LOCALES, cookie: false }), event);
    expect(event.locals.verbalyLocale).toBe('es');
  });

  it('reads a custom cookie name', async () => {
    const event = makeEvent({}, { 'my-locale': 'pt' });
    await run(verbalyHandle({ locales: LOCALES, cookie: 'my-locale' }), event);
    expect(event.locals.verbalyLocale).toBe('pt');
  });

  it('falls back when nothing matches', async () => {
    const event = makeEvent({ 'accept-language': 'fr' });
    await run(verbalyHandle({ locales: LOCALES, fallback: 'es' }), event);
    expect(event.locals.verbalyLocale).toBe('es');

    const bare = makeEvent();
    await run(verbalyHandle({ locales: LOCALES }), bare);
    expect(bare.locals.verbalyLocale).toBe('en');
  });

  it('fills every %verbaly.lang% occurrence in the page', async () => {
    const event = makeEvent({ 'accept-language': 'es' });
    const { opts } = await run(verbalyHandle({ locales: LOCALES }), event);
    const html = '<html lang="%verbaly.lang%"><body data-lang="%verbaly.lang%">';
    expect(opts?.transformPageChunk?.({ html, done: true })).toBe(
      '<html lang="es"><body data-lang="es">',
    );
  });

  it('fills %verbaly.dir% with the locale direction', async () => {
    const event = makeEvent({ 'accept-language': 'ar' });
    const { opts } = await run(verbalyHandle({ locales: ['en', 'ar'] }), event);
    const html = '<html lang="%verbaly.lang%" dir="%verbaly.dir%">';
    expect(opts?.transformPageChunk?.({ html, done: true })).toBe('<html lang="ar" dir="rtl">');
  });

  describe('the language asked for along with the page', () => {
    const FILES = Symbol.for('verbaly.files');
    const left = globalThis as Record<symbol, unknown>;
    beforeEach(() => {
      left[FILES] = { es: ['es-a.js'], pt: ['pt-b.js', 'x.js'] };
    });
    afterEach(() => {
      delete left[FILES];
    });
    const START = 'import("./_app/immutable/entry/start.B1.js")';
    const page = (script: string): string =>
      `<html lang="%verbaly.lang%"><head><title>x</title></head><body><script>${script}</script></body></html>`;
    const shown = async (html: string, language: string): Promise<string> => {
      const { opts } = await run(
        verbalyHandle({ locales: LOCALES }),
        makeEvent({ 'accept-language': language }),
      );
      return opts!.transformPageChunk!({ html, done: true })!;
    };

    it.each([
      ['./_app', START],
      ['/shop/_app', START.replace('./', '/shop/')],
      ['https://cdn.x/_app', START.replace('./', 'https://cdn.x/')],
      ['../_app', "import('../_app/immutable/entry/start.B1.js')"],
    ])('names its files under %s, where Kit starts from', async (folder, script) => {
      const html = await shown(page(script), 'pt');
      expect(html).toContain(
        `<title>x</title><link rel="modulepreload" href="${folder}/immutable/chunks/pt-b.js">` +
          `<link rel="modulepreload" href="${folder}/immutable/chunks/x.js"></head>`,
      );
      expect(html).toContain('<html lang="pt">');
    });

    it('takes the nonce a security policy gave the page', async () => {
      const html = await shown(page(START).replace('<script>', '<script nonce="N0">'), 'es');
      expect(html).toContain('/es-a.js" nonce="N0"></head>');
    });

    it.each([
      ['the source language', START, 'en'],
      ['a page with no script of Kit', '', 'es'],
      ['a build in one file', 'import("./_app/immutable/bundle.B1.js")', 'es'],
    ])('leaves %s as it was', async (_, script, language) => {
      expect(await shown(page(script), language)).not.toContain('modulepreload');
    });

    it('leaves the page as it was where the build left no names', async () => {
      delete left[FILES];
      expect(await shown(page(START), 'es')).not.toContain('modulepreload');
    });
  });

  it('reads the locale from the url, over a cookie that says otherwise', async () => {
    const event = makeEvent({ 'accept-language': 'en' }, { [LOCALE_COOKIE]: 'en' }, '/es/docs');
    await run(verbalyHandle({ locales: LOCALES, routing: 'prefix-except-source' }), event);
    expect(event.locals.verbalyLocale).toBe('es');
  });

  it('serves the unprefixed tree in the source locale, whatever the visitor stored', async () => {
    const event = makeEvent({ 'accept-language': 'pt' }, { [LOCALE_COOKIE]: 'pt' }, '/docs');
    await run(verbalyHandle({ locales: LOCALES, routing: 'prefix-except-source' }), event);
    expect(event.locals.verbalyLocale).toBe('en');
  });

  it('leaves the cookie in charge when no routing is passed', async () => {
    const event = makeEvent({}, { [LOCALE_COOKIE]: 'pt' }, '/es/docs');
    await run(verbalyHandle({ locales: LOCALES }), event);
    expect(event.locals.verbalyLocale).toBe('pt');
  });

  it('honors the base the app is served under', async () => {
    const event = makeEvent({}, { [LOCALE_COOKIE]: 'en' }, '/app/pt/docs');
    await run(
      verbalyHandle({ locales: LOCALES, routing: 'prefix-except-source', base: '/app' }),
      event,
    );
    expect(event.locals.verbalyLocale).toBe('pt');
  });

  it.each([
    ['/', undefined, '/es'],
    ['/?from=mail', undefined, '/es?from=mail'],
    ['/app', '/app', '/app/es'],
    ['/app/', '/app/', '/app/es'],
  ])('under prefix-all it sends %s to the language the visitor reads', async (path, base, to) => {
    const event = makeEvent({ 'accept-language': 'es' }, {}, path);
    const { opts, response } = await run(
      verbalyHandle({ locales: LOCALES, routing: 'prefix-all', base }),
      event,
    );
    expect(response.status).toBe(307);
    expect(response.headers.get('location')).toBe(to);
    expect(opts).toBeUndefined(); // the page behind it never renders
  });

  it.each([
    ['/docs', 'prefix-all', 'GET'],
    ['/es', 'prefix-all', 'GET'],
    ['/es/', 'prefix-all', 'GET'],
    ['/', 'prefix-all', 'POST'],
    ['/', 'prefix-except-source', 'GET'],
    ['/', 'no-prefix', 'GET'],
    ['/', undefined, 'GET'],
  ] as const)('answers %s where it is, with routing %s and %s', async (path, routing, method) => {
    const event = makeEvent({ 'accept-language': 'es' }, {}, path);
    event.request = new Request(event.url, { method, headers: { 'accept-language': 'es' } });
    const { response } = await run(verbalyHandle({ locales: LOCALES, routing }), event);
    expect(response.status).toBe(200);
  });

  it('sends / on while the site is prerendered, where SvelteKit forbids url.search', async () => {
    const event = makeEvent();
    Object.defineProperty(event.url, 'search', {
      get: () => {
        throw new Error('Cannot access url.search on a page with prerendering enabled');
      },
    });
    const { response } = await run(
      verbalyHandle({ locales: LOCALES, routing: 'prefix-all' }),
      event,
    );
    expect(response.headers.get('location')).toBe('/en');
  });

  it('passes the resolved response through', async () => {
    const { response } = await run(verbalyHandle({ locales: LOCALES }), makeEvent());
    expect(await response.text()).toBe('ok');
  });

  it('throws an actionable error without locales (old virtual module)', () => {
    // an outdated @verbaly/vite exports no `locales`: the import arrives undefined
    expect(() => verbalyHandle({ locales: undefined as unknown as string[] })).toThrow(
      'verbaly/app',
    );
    expect(() => verbalyHandle({ locales: [] })).toThrow('@verbaly/vite');
  });

  it('is assignable to @sveltejs/kit Handle (type-level)', () => {
    const handle: Handle = verbalyHandle({ locales: LOCALES });
    expect(typeof handle).toBe('function');
  });
});

describe('verbalyReroute', () => {
  const reroute = verbalyReroute({ locales: LOCALES });
  const at = (path: string): string => reroute({ url: new URL(path, 'http://localhost') });

  it('routes a localized url as its canonical route', () => {
    expect(at('/es/docs')).toBe('/docs');
    expect(at('/pt/docs/format')).toBe('/docs/format');
    expect(at('/es')).toBe('/');
  });

  it('leaves an unprefixed url alone', () => {
    expect(at('/docs')).toBe('/docs');
    expect(at('/')).toBe('/');
  });

  it('never eats a route that merely looks like a tag', () => {
    expect(at('/es-la-guia')).toBe('/es-la-guia');
  });

  it('keeps the base in front', () => {
    const scoped = verbalyReroute({ locales: LOCALES, base: '/app' });
    expect(scoped({ url: new URL('/app/es/docs', 'http://localhost') })).toBe('/app/docs');
  });

  it('throws an actionable error without locales', () => {
    expect(() => verbalyReroute({ locales: [] })).toThrow('verbaly/app');
  });

  it('is assignable to @sveltejs/kit Reroute (type-level)', () => {
    const hook: Reroute = verbalyReroute({ locales: LOCALES });
    expect(typeof hook).toBe('function');
  });
});

describe('verbalyNavigate', () => {
  const page = globalThis as Record<symbol, unknown>;
  const PAGE = Symbol.for('verbaly.page');
  const at = (path: string) => ({ url: new URL(path, 'http://localhost') });
  let land: Record<string, (ok: boolean) => void>;
  let instance: ReturnType<typeof createVerbaly>;

  beforeEach(() => {
    land = {};
    const loader = (locale: string, hi: string) => () =>
      new Promise<{ hi: string }>((resolve, reject) => {
        land[locale] = (ok) => (ok ? resolve({ hi }) : reject(new Error('gone')));
      });
    instance = createVerbaly({
      locale: 'en',
      fallback: 'en',
      messages: { en: { hi: 'Hello' } },
      loaders: { es: loader('es', 'Hola'), pt: loader('pt', 'Olá') },
    });
    page[PAGE] = [instance];
  });
  afterEach(() => {
    delete page[PAGE];
  });

  const except = () => verbalyNavigate({ locales: LOCALES, routing: 'prefix-except-source' });

  it('has the texts before the page, and switches along with it', async () => {
    const ready = except()({ from: at('/docs'), to: at('/es/docs') });
    land.es!(true);
    const arrive = await ready;
    // the page being left is still on screen
    expect(instance.locale).toBe('en');
    arrive!();
    expect(instance.locale).toBe('es');
    expect(instance.t('hi')).toBe('Hola');
  });

  it('comes back to the source language, where the address names none', async () => {
    instance.setLocale('es');
    const arrive = await except()({ from: at('/es/docs'), to: at('/docs') });
    arrive!();
    expect(instance.locale).toBe('en');
  });

  it('leaves the page alone on a link that keeps the language', async () => {
    expect(await except()({ from: at('/docs'), to: at('/about') })).toBeUndefined();
    expect(await except()({ from: at('/es'), to: at('/es/about') })).toBeUndefined();
  });

  it('keeps the language on an address that names none under prefix-all, and under no-prefix', async () => {
    const all = verbalyNavigate({ locales: LOCALES, routing: 'prefix-all' });
    expect(await all({ from: at('/es'), to: at('/docs') })).toBeUndefined();
    const none = verbalyNavigate({ locales: LOCALES, routing: 'no-prefix' });
    expect(await none({ from: at('/'), to: at('/es') })).toBeUndefined();
  });

  it('ends in the language of the last link, whichever catalog lands last', async () => {
    const navigate = except();
    const es = navigate({ from: at('/docs'), to: at('/es/docs') });
    const pt = navigate({ from: at('/docs'), to: at('/pt/docs') });
    land.pt!(true);
    const arrivePt = await pt;
    land.es!(true);
    const arriveEs = await es;
    // kit runs what both returned once the last one is on screen
    arrivePt!();
    arriveEs!();
    expect(instance.locale).toBe('pt');
  });

  it('goes on to the page when its catalog does not load', async () => {
    const ready = except()({ from: at('/docs'), to: at('/es/docs') });
    land.es!(false);
    const arrive = await ready;
    arrive!();
    expect(instance.locale).toBe('es');
    expect(instance.t('hi')).toBe('Hello');
  });

  it('reads the language behind the base', async () => {
    const scoped = verbalyNavigate({
      locales: LOCALES,
      routing: 'prefix-except-source',
      base: '/app',
    });
    const ready = scoped({ from: at('/app/docs'), to: at('/app/es/docs') });
    land.es!(true);
    (await ready)!();
    expect(instance.locale).toBe('es');
  });

  it('throws an actionable error without locales', () => {
    expect(() => verbalyNavigate({ locales: [], routing: 'prefix-all' })).toThrow('verbaly/app');
  });

  it('is what onNavigate takes (type-level)', () => {
    const callback: Parameters<typeof onNavigate>[0] = except();
    expect(typeof callback).toBe('function');
  });
});

describe('switchLocale (server-side)', () => {
  it('is SSR-safe without a DOM: loads then sets, no throw', async () => {
    const calls: string[] = [];
    const instance = {
      loadLocale: (locale: string) => {
        calls.push(`load:${locale}`);
        return Promise.resolve();
      },
      setLocale: (locale: string) => {
        calls.push(`set:${locale}`);
      },
    };
    await expect(switchLocale(instance, 'es')).resolves.toBeUndefined();
    expect(calls).toEqual(['load:es', 'set:es']);
  });
});
