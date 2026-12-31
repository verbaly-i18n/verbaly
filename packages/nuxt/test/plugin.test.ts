// default node environment: the SSR surface (no DOM)
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Verbaly } from 'verbaly';
import plugin from '../src/runtime/plugin';
import {
  headInputs,
  navigate,
  resetNuxtMock,
  seedState,
  setAppConfig,
  setRequestUrl,
} from './mocks/imports';
import { loadedLocales, setRouting } from './mocks/virtual-verbaly';

const runPlugin = plugin as unknown as (nuxtApp: unknown) => Promise<void>;

function makeNuxtApp(headers?: Record<string, string>) {
  const provided: unknown[] = [];
  const vueApp = {
    use(p: { install(app: never): void }) {
      p.install({ provide: (_key: unknown, value: unknown) => provided.push(value) } as never);
      return vueApp;
    },
  };
  return {
    provided,
    nuxtApp: {
      vueApp,
      ...(headers ? { ssrContext: { event: { headers: new Headers(headers) } } } : {}),
    },
  };
}

async function run(headers?: Record<string, string>): Promise<Verbaly> {
  const { nuxtApp, provided } = makeNuxtApp(headers);
  await runPlugin(nuxtApp);
  return provided[0] as Verbaly;
}

beforeEach(() => {
  resetNuxtMock();
  loadedLocales.length = 0;
});

describe('runtime plugin (server)', () => {
  it('negotiates the locale from Accept-Language', async () => {
    const instance = await run({ 'accept-language': 'es-PE,en;q=0.8' });
    expect(instance.locale).toBe('es');
    expect(instance.t('greet')).toBe('Hola'); // catalog awaited before install: no flash
  });

  it('prefers the cookie over the header', async () => {
    const instance = await run({ cookie: 'verbaly-locale=pt', 'accept-language': 'es' });
    expect(instance.locale).toBe('pt');
    expect(instance.t('greet')).toBe('Olá');
  });

  it('narrows a regional cookie value', async () => {
    const instance = await run({ cookie: 'verbaly-locale=es-PE' });
    expect(instance.locale).toBe('es');
  });

  it('ignores an unsupported cookie and falls back to the header', async () => {
    const instance = await run({ cookie: 'verbaly-locale=fr', 'accept-language': 'pt-BR' });
    expect(instance.locale).toBe('pt');
  });

  it('falls back to the source locale when nothing matches', async () => {
    const instance = await run({ 'accept-language': 'fr' });
    expect(instance.locale).toBe('en');
    expect(loadedLocales).toEqual([]); // source catalog is inline: nothing to load
  });

  it('skips the cookie when the module sets cookie: false', async () => {
    resetNuxtMock({ verbaly: { cookie: false } });
    const instance = await run({ cookie: 'verbaly-locale=pt', 'accept-language': 'es' });
    expect(instance.locale).toBe('es');
  });

  it('reads a custom cookie name', async () => {
    resetNuxtMock({ verbaly: { cookie: 'my-locale' } });
    const instance = await run({ cookie: 'verbaly-locale=es; my-locale=pt' });
    expect(instance.locale).toBe('pt');
  });

  it('skips cookie parts with no "=" and still finds the locale', async () => {
    const instance = await run({ cookie: 'flagonly; verbaly-locale=pt' });
    expect(instance.locale).toBe('pt');
  });

  it('falls back when a cookie value cannot be percent-decoded', async () => {
    // a lone % makes decodeURIComponent throw: the raw value is kept, then ignored as a locale
    const instance = await run({ cookie: 'verbaly-locale=%', 'accept-language': 'es' });
    expect(instance.locale).toBe('es');
  });

  it('honors a custom fallback', async () => {
    resetNuxtMock({ verbaly: { fallback: 'pt' } });
    const instance = await run({ 'accept-language': 'fr' });
    expect(instance.locale).toBe('pt');
  });

  it('hydration: reuses the payload locale without re-negotiating', async () => {
    // no ssrContext (client): the state seeded from the payload must win untouched
    seedState('verbaly:locale', 'es');
    const instance = await run();
    expect(instance.locale).toBe('es');
    expect(instance.t('greet')).toBe('Hola');
  });

  it('sets <html lang> and keeps it in sync with the live locale', async () => {
    const instance = await run({ 'accept-language': 'es' });
    const head = headInputs[0] as { htmlAttrs: { lang: { value: string } } };
    expect(head.htmlAttrs.lang.value).toBe('es');

    await instance.loadLocale('pt');
    instance.setLocale('pt');
    expect(head.htmlAttrs.lang.value).toBe('pt');
  });

  it('sets <html dir> and keeps it in sync with the live locale', async () => {
    const instance = await run({ 'accept-language': 'es' });
    const head = headInputs[0] as { htmlAttrs: { dir: { value: string } } };
    expect(head.htmlAttrs.dir.value).toBe('ltr');

    await instance.loadLocale('ar');
    instance.setLocale('ar');
    expect(head.htmlAttrs.dir.value).toBe('rtl');
  });

  it('gives every request its own instance: no locale leaking', async () => {
    const first = await run({ 'accept-language': 'pt' });
    resetNuxtMock(); // next request: fresh nuxt app state
    const second = await run({ 'accept-language': 'es' });
    expect(first).not.toBe(second);
    expect(first.locale).toBe('pt'); // untouched by the second request
    expect(second.locale).toBe('es');
  });
});

describe('runtime plugin (locale from the url)', () => {
  afterEach(() => setRouting('no-prefix'));

  it('reads the url over a cookie that says otherwise', async () => {
    setRouting('prefix-except-source');
    setRequestUrl('/es/docs');
    const instance = await run({ cookie: 'verbaly-locale=pt', 'accept-language': 'pt' });
    expect(instance.locale).toBe('es');
    expect(instance.t('greet')).toBe('Hola');
  });

  it('serves the unprefixed tree in the source locale', async () => {
    setRouting('prefix-except-source');
    setRequestUrl('/docs');
    const instance = await run({ cookie: 'verbaly-locale=pt' });
    expect(instance.locale).toBe('en');
  });

  it('honors the app baseURL', async () => {
    setRouting('prefix-except-source');
    setRequestUrl('/app/pt/docs', '/app');
    const instance = await run({ cookie: 'verbaly-locale=en' });
    expect(instance.locale).toBe('pt');
  });

  it('leaves the cookie in charge under no-prefix', async () => {
    setRequestUrl('/es/docs');
    const instance = await run({ cookie: 'verbaly-locale=pt' });
    expect(instance.locale).toBe('pt');
  });
});

describe('runtime plugin (a link inside the app)', () => {
  afterEach(() => setRouting('no-prefix'));

  it('follows the address into the language of the page it opens', async () => {
    setRouting('prefix-except-source');
    const instance = await run();
    await navigate('/es/docs');
    expect(instance.locale).toBe('es');
    expect(instance.t('greet')).toBe('Hola');
    await navigate('/docs');
    expect(instance.locale).toBe('en');
  });

  // Proved able to fail by setting it on every navigation: any link undid the choice.
  it('keeps a language chosen in place until the address itself changes language', async () => {
    setRouting('prefix-except-source');
    const instance = await run();
    await instance.loadLocale('pt');
    instance.setLocale('pt');
    await navigate('/docs');
    await navigate('/docs#top');
    expect(instance.locale).toBe('pt');
    await navigate('/es');
    expect(instance.locale).toBe('es');
    await navigate('/docs');
    expect(instance.locale).toBe('en');
  });

  it('reads a language in any case, as the router matches its path', async () => {
    setRouting('prefix-except-source');
    setRequestUrl('/ES/docs');
    const instance = await run();
    expect(instance.locale).toBe('es');
    await navigate('/zh-hant/docs');
    expect(instance.locale).toBe('zh-Hant');
  });

  it('has the catalog in hand before the page shows', async () => {
    setRouting('prefix-except-source');
    const instance = await run();
    const painted: string[] = [];
    instance.subscribe(() => {
      if (instance.locale === 'es') painted.push(instance.t('greet'));
    });
    await navigate('/es');
    expect(painted).not.toContain('Hello');
  });

  it('stays in its language when the navigation did not happen', async () => {
    setRouting('prefix-except-source');
    const instance = await run();
    await navigate('/es/docs', new Error('a guard said no'));
    expect(instance.locale).toBe('en');
  });

  it('keeps the language on an address that names none under prefix-all', async () => {
    setRouting('prefix-all');
    setRequestUrl('/es');
    const instance = await run();
    await navigate('/docs');
    expect(instance.locale).toBe('es');
  });

  it('leaves the language alone under no-prefix, where a saved choice decides it', async () => {
    const instance = await run({ 'accept-language': 'pt' });
    await navigate('/es');
    expect(instance.locale).toBe('pt');
  });
});

describe('runtime plugin (the language asked for along with the page)', () => {
  const FILES = Symbol.for('verbaly.files');
  const left = globalThis as Record<symbol, unknown>;
  beforeEach(() => {
    left[FILES] = { es: ['es-a.js'], pt: ['pt-b.js', 'x.js'] };
  });
  afterEach(() => {
    delete left[FILES];
  });
  const links = (): unknown[] =>
    headInputs.flatMap((input) => (input as { link?: { href: string }[] }).link ?? []);

  it.each([
    [{}, '/_nuxt/'],
    [{ baseURL: '/', buildAssetsDir: '/_nuxt/', cdnURL: '' }, '/_nuxt/'],
    [{ baseURL: '/shop/', buildAssetsDir: 'files' }, '/shop/files/'],
    [
      { baseURL: '/shop/', buildAssetsDir: '/_nuxt/', cdnURL: 'https://cdn.x' },
      'https://cdn.x/_nuxt/',
    ],
  ])('names its files where %o serves them', async (app, folder) => {
    setAppConfig(app);
    await run({ 'accept-language': 'pt' });
    expect(links()).toEqual([
      { rel: 'modulepreload', href: `${folder}pt-b.js` },
      { rel: 'modulepreload', href: `${folder}x.js` },
    ]);
  });

  it('names nothing in the source language, nor in the browser', async () => {
    await run({ 'accept-language': 'en' });
    seedState('verbaly:locale', 'es');
    await run();
    expect(links()).toEqual([]);
  });

  it('names nothing where the build left no names', async () => {
    delete left[FILES];
    await run({ 'accept-language': 'es' });
    expect(links()).toEqual([]);
  });
});

describe('runtime plugin (the front door)', () => {
  afterEach(() => setRouting('no-prefix'));

  it('sends / to the language the visitor reads, with its search, under prefix-all', async () => {
    setRouting('prefix-all');
    await run({ 'accept-language': 'es' });
    expect(await navigate('/?from=mail#top')).toEqual({
      to: '/es?from=mail#top',
      redirectCode: 307,
    });
  });

  it.each([
    ['prefix-all', '/docs'],
    ['prefix-all', '/es'],
    ['prefix-except-source', '/'],
    ['no-prefix', '/'],
  ] as const)('under %s it lets %s through', async (routing, address) => {
    setRouting(routing);
    await run({ 'accept-language': 'es' });
    expect(await navigate(address)).toBeUndefined();
  });
});
