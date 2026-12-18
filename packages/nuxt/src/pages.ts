// structural subset of NuxtPage, as `pages:resolved` hands it over
export interface NuxtPageLike {
  path: string;
  name?: string | false;
  alias?: string | string[];
  redirect?: unknown;
  children?: NuxtPageLike[];
}

// the folder names an app gives to its languages when it routes them itself
export const LANGUAGE_NAMES = new Set(['locale', 'lang', 'language', 'lng']);

const spokenBy = (locales: string[], path: string): boolean =>
  locales.some((locale) => path === `/${locale}` || path.startsWith(`/${locale}/`));
// the address of a page in a language: a nested path and one that already has its own stay
const into = (locales: string[], locale: string, path: string): string =>
  path.startsWith('/') && !path.startsWith('//') && !spokenBy(locales, path)
    ? `/${locale}${path === '/' ? '' : path}`
    : path;

// the param a path starts with, except a catch-all, which is no folder
const rootParam = (path: string): string | undefined => /^\/:(\w+)(?!\w|\(\.\*\))/.exec(path)?.[1];

// [[locale]]/about.vue: the app routes its languages itself, by name or because home lives there
function hasLanguageFolder(pages: NuxtPageLike[]): boolean {
  const params = pages.map(({ path }) => rootParam(path)).filter((name) => name !== undefined);
  if (params.some((name) => LANGUAGE_NAMES.has(name))) return true;
  const shared = params.some((name, at) => params.indexOf(name) !== at);
  return shared && !pages.some(({ path }) => path === '/');
}

const aliasesOf = ({ alias }: NuxtPageLike): string[] =>
  alias === undefined ? [] : [alias].flat();

// a page per language, as @nuxtjs/i18n names them: to the router, an alias is the same page
export function addLanguagePaths(pages: NuxtPageLike[], locales: string[]): void {
  if (hasLanguageFolder(pages)) return;
  const taken = new Set(pages.flatMap((page) => [page.path, ...aliasesOf(page)]));
  const namesOf = ({ name, children }: NuxtPageLike): unknown[] => [
    name,
    ...(children ?? []).flatMap(namesOf),
  ];
  const named = new Set(pages.flatMap(namesOf));

  const copy = (page: NuxtPageLike, locale: string): NuxtPageLike => {
    const local = (path: string): string => into(locales, locale, path);
    // a target the app builds at runtime is its own to aim
    const aim = (target: unknown): unknown => {
      if (typeof target === 'string') return local(target);
      if (typeof target !== 'object' || target === null) return target;
      const { name, path } = target as { name?: unknown; path?: unknown };
      return {
        ...target,
        ...(name !== undefined && named.has(name) && { name: `${name as string}___${locale}` }),
        ...(typeof path === 'string' && { path: local(path) }),
      };
    };
    const { name, redirect, children } = page;
    const alias = aliasesOf(page)
      .map(local)
      .filter((path) => !taken.has(path));
    return {
      ...page,
      path: local(page.path),
      ...(name && { name: `${name}___${locale}` }),
      ...(page.alias !== undefined && { alias }),
      ...(redirect !== undefined && { redirect: aim(redirect) }),
      ...(children && { children: children.map((child) => copy(child, locale)) }),
    };
  };

  const added = locales.flatMap((locale) => pages.map((page) => copy(page, locale)));
  // first in the list: of two pages with one name the router keeps the last, the app's own
  pages.unshift(...added.filter(({ path }) => !taken.has(path)));
}

// what Nuxt's route rules say about an address: a guard on /admin has to hold on /es/admin too
export function addLanguageRules(rules: Record<string, object>, locales: string[]): void {
  for (const [path, rule] of Object.entries(rules)) {
    // a rule for everything covers the copies, and an endpoint has no language
    if (path === '/**' || /^\/(?:api(?:\/|$)|_)/.test(path) || 'proxy' in rule) continue;
    for (const locale of locales) {
      const local = (to: string): string => into(locales, locale, to);
      const address = local(path);
      if (address in rules) continue;
      const { redirect } = rule as { redirect?: string | { to: string } };
      rules[address] = {
        ...rule,
        ...(typeof redirect === 'string' && { redirect: local(redirect) }),
        ...(typeof redirect === 'object' && {
          redirect: { ...redirect, to: local(redirect.to) },
        }),
      };
    }
  }
}
