import {
  addRouteMiddleware,
  defineNuxtPlugin,
  navigateTo,
  useHead,
  useRequestURL,
  useRouter,
  useRuntimeConfig,
  useState,
} from '#imports';
import { verbalyPlugin, type VerbalyPlugin } from '@verbaly/vue';
import {
  LOCALE_STORAGE_KEY,
  localeDirection,
  localeFromPath,
  persistLocale,
  resolveRequestLocale,
  switchLocale,
  type SwitchLocaleOptions,
  type Verbaly,
} from 'verbaly';
import {
  createRequestInstance,
  locales,
  routing,
  sourceLocale,
  trailingSlash,
} from 'virtual:verbaly';
import { shallowRef } from 'vue';

interface AppConfig {
  baseURL?: string;
  buildAssetsDir?: string;
  cdnURL?: string;
}

interface VerbalyRuntimeConfig {
  cookie?: string | false;
  fallback?: string;
}

// structural subset of NuxtApp: the real one arrives at runtime
interface NuxtAppLike {
  vueApp: { use(plugin: VerbalyPlugin): unknown };
  ssrContext?: { event?: { headers?: { get(name: string): string | null } } };
}

// one cookie value out of a Cookie header / document.cookie
function readCookie(header: string | null | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const value = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  }
  return undefined;
}

// the router opens /PT-br/about as /pt-BR/about, so the language is read as the project writes it
const spelled = (path: string): string =>
  path
    .split('/')
    .map((part) => locales.find((l) => l.toLowerCase() === part.toLowerCase()) ?? part)
    .join('/');

// a link to /es reads in Spanish: the address decides when it changes language, and only then
function followAddress(instance: Verbaly, unprefixed: string | undefined): void {
  const localeOf = (path: string): string =>
    localeFromPath({ supported: locales, path: spelled(path) }) ?? unprefixed ?? current;
  let current = instance.locale;
  const router = useRouter();
  // its texts first, then the switch along with the page: the one being left never changes
  router.beforeResolve(async (to) => {
    const next = localeOf(to.path);
    if (next !== current) await instance.loadLocale(next);
  });
  router.afterEach((to, _from, failure) => {
    const next = localeOf(to.path);
    if (failure || next === current) return;
    current = next;
    instance.setLocale(next);
  });
}

// the page's language along with the page's script, and not once that script asks for it
function announce(locale: string, app: AppConfig = {}): void {
  const files = (globalThis as Record<symbol, Record<string, string[]> | undefined>)[
    Symbol.for('verbaly.files')
  ];
  if (!files || !Object.hasOwn(files, locale)) return;
  const dir = (app.buildAssetsDir ?? '/_nuxt/').split('/').filter(Boolean).join('/');
  const folder = `${(app.cdnURL || app.baseURL || '/').replace(/\/$/, '')}/${dir}/`;
  useHead({ link: files[locale]!.map((file) => ({ rel: 'modulepreload', href: folder + file })) });
}

// what useLocale and switchLocale run here: the cookie the server reads, and Nuxt's own router
function switchInNuxt(instance: Verbaly, cookie: string | false, baseURL = '/'): void {
  const router = useRouter();
  const base = baseURL.replace(/\/+$/, '');
  const run = (locale: string, options?: SwitchLocaleOptions): Promise<void> =>
    switchLocale(instance, locale, {
      cookie,
      routing,
      supported: locales,
      sourceLocale,
      trailingSlash,
      base,
      navigate: async (path) => {
        // the router adds the base itself, and a guard that says no leaves the page as it was
        const failure = await router.push(path.slice(base.length) || '/');
        if (failure) persistLocale(instance.locale, false);
      },
      ...options,
    });
  Object.assign(instance, { [Symbol.for('verbaly.switch')]: run });
}

export default defineNuxtPlugin(async (nuxtApp: NuxtAppLike) => {
  if (!Array.isArray(locales) || locales.length === 0) {
    throw new Error(
      "[verbaly] no `locales` in 'verbaly/app': declare them in verbaly.config " +
        'or in the module options (`verbaly: { locales: [...] }` in nuxt.config)',
    );
  }
  const runtime = useRuntimeConfig();
  const config = (runtime.public.verbaly ?? {}) as VerbalyRuntimeConfig;
  const cookieName = config.cookie === false ? false : config.cookie || LOCALE_STORAGE_KEY;
  const fallback = config.fallback ?? sourceLocale;
  // the address is the same on both sides of hydration, unlike the header and the cookie
  const url = { path: spelled(useRequestURL().pathname), routing, base: runtime.app?.baseURL };

  // negotiated on the server, hydrated from the payload: the client renders the same locale
  const locale = useState<string>('verbaly:locale', () => {
    const headers = nuxtApp.ssrContext?.event?.headers;
    if (headers) {
      return resolveRequestLocale({
        supported: locales,
        ...url,
        cookie: cookieName ? readCookie(headers.get('cookie'), cookieName) : undefined,
        header: headers.get('accept-language'),
        fallback,
      });
    }
    // client-only app (ssr: false): url → cookie → navigator.languages → fallback
    return resolveRequestLocale({
      supported: locales,
      ...url,
      cookie:
        cookieName && typeof document !== 'undefined'
          ? readCookie(document.cookie, cookieName)
          : undefined,
      header:
        typeof navigator !== 'undefined'
          ? (navigator.languages?.join(',') ?? navigator.language)
          : undefined,
      fallback,
    });
  });

  // fresh instance per request, catalog awaited BEFORE render: the no-FOUC contract
  const instance = await createRequestInstance(locale.value);
  nuxtApp.vueApp.use(verbalyPlugin(instance));
  switchInNuxt(instance, cookieName, runtime.app?.baseURL);
  if (nuxtApp.ssrContext) announce(locale.value, runtime.app);

  // <html lang> and <html dir> follow the live locale
  const lang = shallowRef(instance.locale);
  const dir = shallowRef(localeDirection(instance.locale));
  instance.subscribe(() => {
    lang.value = instance.locale;
    dir.value = localeDirection(instance.locale);
  });
  useHead({ htmlAttrs: { lang, dir } });

  if (routing === 'no-prefix') return;
  followAddress(instance, routing === 'prefix-except-source' ? fallback : undefined);
  if (routing !== 'prefix-all') return;
  // every page has its language in the address, so the front door sends each visitor to theirs
  addRouteMiddleware(
    (to) => {
      if (to.path !== '/') return;
      // a string: the router of an app without pages ignores a location object
      const home = `/${instance.locale}${to.fullPath.slice(1)}`;
      return navigateTo(home, { redirectCode: 307 });
    },
    { global: true },
  );
});
