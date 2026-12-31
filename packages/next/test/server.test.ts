import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Routing, TrailingSlash } from 'verbaly';

const jar = {
  cookieName: 'verbaly-locale',
  cookie: undefined as string | undefined,
  header: undefined as string | undefined,
  reads: 0,
};

vi.mock('next/headers', () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) =>
        name === jar.cookieName && jar.cookie !== undefined ? { value: jar.cookie } : undefined,
    }),
  headers: () => {
    // counted because reading it is exactly what opts a Next route out of static rendering
    jar.reads += 1;
    return Promise.resolve({
      get: (name: string) => (name === 'accept-language' ? (jar.header ?? null) : null),
    });
  },
}));

// what next/navigation's notFound() throws, and Next answers with a 404
const NOT_FOUND = 'NEXT_HTTP_ERROR_FALLBACK;404';

// what Next 15 and later put in this store while a route handler runs
const route = { store: undefined as { isAppRoute?: boolean } | undefined };

vi.mock('next/dist/server/app-render/action-async-storage.external', () => ({
  actionAsyncStorage: { getStore: () => route.store },
}));

// the mock by its own path, not through the alias: same module instance, and its real types
async function load(
  options: {
    cookie?: string | false;
    fallback?: string;
    routing?: Routing;
    trailingSlash?: TrailingSlash;
    rootLocale?: () => Promise<string | undefined>;
    pageMessages?: (locale: string) => Promise<Record<string, string> | undefined>;
  } = {},
) {
  vi.resetModules();
  const virtual = await import('./mocks/virtual-verbaly');
  const server = await import('./mocks/virtual-verbaly-server');
  server.setRootLocale(options.rootLocale);
  server.setPageMessages(options.pageMessages);
  virtual.requestOptions.cookie = options.cookie;
  virtual.requestOptions.fallback = options.fallback;
  virtual.setRouting(options.routing ?? 'no-prefix');
  virtual.setTrailingSlash(options.trailingSlash);
  return import('../src/server');
}

beforeEach(() => {
  jar.cookieName = 'verbaly-locale';
  jar.cookie = undefined;
  jar.header = undefined;
  jar.reads = 0;
  route.store = undefined;
});

describe('getT with a locale, for an OG image, a sitemap or an email', () => {
  it('answers in that locale and never reads headers, so the route can stay static', async () => {
    jar.header = 'en';
    const server = await load();
    const t = await server.getT({ locale: 'es' });
    expect(t('greeting')).toBe('Hola');
    expect(jar.reads).toBe(0);
  });

  it('narrows a regional tag, and falls to the source for a locale the project lacks', async () => {
    const server = await load();
    expect((await server.getT({ locale: 'es-MX' }))('greeting')).toBe('Hola');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect((await server.getT({ locale: 'fr' }))('greeting')).toBe('Hello');
    expect(warn.mock.calls.flat().join('\n')).toContain('getT was asked for a locale');
    warn.mockRestore();
  });
});

describe('Trans for Server Components', () => {
  it('renders in the request locale with no provider and no hook', async () => {
    jar.header = 'es';
    const server = await load();
    // called outside any React render: a hook in there would throw, a context would be empty
    const element = await server.Trans({ id: 'greeting' });
    expect(renderToStaticMarkup(element)).toBe('Hola');
  });

  it('renders its children as written when the compiler never saw it', async () => {
    const server = await load();
    const element = await server.Trans({ children: 'Plain text' });
    expect(renderToStaticMarkup(element)).toBe('Plain text');
  });
});

describe('@verbaly/next/server', () => {
  it('negotiates from Accept-Language', async () => {
    jar.header = 'es-MX;q=0.9, en;q=0.5';
    const server = await load();
    expect(await server.getRequestLocale()).toBe('es');
    const t = await server.getT();
    expect(t('greeting')).toBe('Hola');
  });

  it('cookie beats header', async () => {
    jar.cookie = 'es';
    jar.header = 'en';
    const server = await load();
    expect(await server.getRequestLocale()).toBe('es');
  });

  it('falls back to the source locale', async () => {
    const server = await load();
    expect(await server.getRequestLocale()).toBe('en');
  });

  it('honors a custom cookie name', async () => {
    jar.cookieName = 'lang';
    jar.cookie = 'es';
    const server = await load({ cookie: 'lang' });
    expect(await server.getRequestLocale()).toBe('es');
  });

  it('cookie: false ignores the cookie', async () => {
    jar.cookie = 'es';
    const server = await load({ cookie: false });
    expect(await server.getRequestLocale()).toBe('en');
  });

  it('honors the fallback option', async () => {
    const server = await load({ fallback: 'es' });
    expect(await server.getRequestLocale()).toBe('es');
  });

  it('getVerbaly returns a request-scoped instance with the catalog loaded', async () => {
    jar.header = 'es';
    const server = await load();
    const instance = await server.getVerbaly();
    expect(instance.locale).toBe('es');
    expect(instance.t('farewell')).toBe('Chau');
  });

  it('getVerbalyProps omits messages for the source locale', async () => {
    const server = await load();
    expect(await server.getVerbalyProps()).toEqual({ locale: 'en' });
  });

  it('getVerbalyProps serializes the negotiated catalog', async () => {
    jar.header = 'es';
    const server = await load();
    expect(await server.getVerbalyProps()).toEqual({
      locale: 'es',
      messages: { greeting: 'Hola', farewell: 'Chau' },
    });
  });

  it('sends what a build says its pages need, and the whole catalog where it says nothing', async () => {
    jar.header = 'es';
    const page = async (locale: string) => (locale === 'es' ? { greeting: 'Hola' } : undefined);
    const server = await load({ pageMessages: page });
    expect(await server.getVerbalyProps()).toEqual({
      locale: 'es',
      messages: { greeting: 'Hola' },
    });
    // a Server Component still reads all of it
    expect((await server.getT())('farewell')).toBe('Chau');
    const whole = await load({ pageMessages: async () => undefined });
    expect((await whole.getVerbalyProps()).messages).toHaveProperty('farewell');
  });
});

describe('setRequestLocale', () => {
  it('takes the [locale] segment over the cookie and the header', async () => {
    jar.cookie = 'en';
    jar.header = 'en-US';
    const server = await load();
    server.setRequestLocale('es');
    expect(await server.getRequestLocale()).toBe('es');
    const t = await server.getT();
    expect(t('greeting')).toBe('Hola');
  });

  it('never reads headers, which is what keeps the route statically rendered', async () => {
    const server = await load();
    server.setRequestLocale('es');
    await server.getT();
    expect(jar.reads).toBe(0);
  });

  it('still negotiates when no segment declared a locale', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    jar.header = 'es';
    const server = await load();
    expect(await server.getRequestLocale()).toBe('es');
    expect(jar.reads).toBe(1);
    // no-prefix: the cookie and the header are where the locale lives, so nothing to say
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('narrows a regional segment the way a url segment narrows', async () => {
    const server = await load();
    server.setRequestLocale('es-419');
    expect(await server.getRequestLocale()).toBe('es');
  });

  it('answers 404 under prefix-all when the segment is not one of the locales', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    jar.header = 'es';
    const server = await load({ routing: 'prefix-all' });
    server.setRequestLocale('fr');
    await expect(server.getRequestLocale()).rejects.toMatchObject({ digest: NOT_FOUND });
    // a header read in a prerendered page is a 500, which is what this used to answer
    expect(jar.reads).toBe(0);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('answers in the source under prefix-except-source, where no prefix means the source', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    jar.header = 'es';
    const server = await load({ routing: 'prefix-except-source' });
    server.setRequestLocale('about');
    expect(await server.getRequestLocale()).toBe('en');
    expect(jar.reads).toBe(0);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('warns and answers in the source under no-prefix when the segment is no locale', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    jar.header = 'es';
    const server = await load();
    server.setRequestLocale('fr');
    expect(await server.getRequestLocale()).toBe('en');
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('setRequestLocale was given a locale the project does not have'),
    );
    warn.mockRestore();
  });

  // Proved able to fail by dropping the routing check: the recipe misses its routing line silently.
  it('warns when routing says urls carry no locale, since a segment says they do', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const server = await load();
    server.setRequestLocale('es');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('routing is "no-prefix"'));
    warn.mockRestore();
  });

  it('stays quiet when routing puts the locale in the url', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const server = await load({ routing: 'prefix-all' });
    server.setRequestLocale('es');
    expect(await server.getRequestLocale()).toBe('es');
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('the root segment, through next/root-params', () => {
  it('answers in a page that never called setRequestLocale, reading no header', async () => {
    jar.cookie = 'en';
    jar.header = 'en';
    const server = await load({ routing: 'prefix-all', rootLocale: async () => 'es' });
    expect(await server.getRequestLocale()).toBe('es');
    expect((await server.getT())('greeting')).toBe('Hola');
    expect(jar.reads).toBe(0);
  });

  it('negotiates where next/root-params throws, as it does in a route handler', async () => {
    jar.header = 'es';
    const server = await load({
      routing: 'prefix-all',
      rootLocale: () => Promise.reject(new Error('used in a Route Handler')),
    });
    expect(await server.getRequestLocale()).toBe('es');
    expect(jar.reads).toBe(1);
  });

  it('keeps setRequestLocale first, so a layout that declares one is never second-guessed', async () => {
    const server = await load({ routing: 'prefix-all', rootLocale: async () => 'en' });
    server.setRequestLocale('es');
    expect(await server.getRequestLocale()).toBe('es');
  });

  it('answers 404 for a segment that is not one of the locales, reading no header', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    jar.cookie = 'es';
    jar.header = 'es';
    const server = await load({ routing: 'prefix-all', rootLocale: async () => 'favicon.ico' });
    await expect(server.getT()).rejects.toMatchObject({ digest: NOT_FOUND });
    expect(jar.reads).toBe(0);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('reads a segment that is no locale as the source under prefix-except-source', async () => {
    jar.cookie = 'es';
    const server = await load({
      routing: 'prefix-except-source',
      rootLocale: async () => 'pricing',
    });
    expect((await server.getT())('greeting')).toBe('Hello');
    expect(jar.reads).toBe(0);
  });

  it('warns when the url carries the locale and nothing in this segment can read it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    jar.cookie = 'en';
    const server = await load({ routing: 'prefix-all' });
    expect(await server.getRequestLocale()).toBe('en');
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('found no locale for this segment, so it read the cookie'),
    );
    warn.mockRestore();
  });

  // Next 15 to 16.2 have no root params, so the front door of a prefix-all site warned here
  it('stays quiet in a route handler, where reading the cookie is the point', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    jar.cookie = 'es';
    route.store = { isAppRoute: true };
    const server = await load({ routing: 'prefix-all' });
    expect(await server.getRequestLocale()).toBe('es');
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('getAlternates', () => {
  it('gives the hreflang set and the canonical for the page', async () => {
    const server = await load({ routing: 'prefix-except-source' });
    expect(server.getAlternates({ path: '/es/docs', baseUrl: 'https://x.dev' })).toEqual({
      canonical: 'https://x.dev/es/docs',
      languages: {
        en: 'https://x.dev/docs',
        es: 'https://x.dev/es/docs',
        'x-default': 'https://x.dev/docs',
      },
    });
  });

  it("writes every href in the site's own form, the homes included", async () => {
    const server = await load({ routing: 'prefix-except-source', trailingSlash: 'never' });
    expect(server.getAlternates({ path: '/', baseUrl: 'https://x.dev' }).languages).toEqual({
      en: 'https://x.dev/',
      es: 'https://x.dev/es',
      'x-default': 'https://x.dev/',
    });
  });

  it('points the canonical at the source tree for an unprefixed path', async () => {
    const server = await load({ routing: 'prefix-except-source' });
    const { canonical } = server.getAlternates({ path: '/docs', baseUrl: 'https://x.dev' });
    expect(canonical).toBe('https://x.dev/docs');
  });

  it('writes nothing under no-prefix, where one url answers every language', async () => {
    const server = await load();
    expect(server.getAlternates({ path: '/docs' })).toEqual({
      canonical: undefined,
      languages: {},
    });
  });
});
