import { describe, expect, it } from 'vitest';
import { addLanguagePaths, addLanguageRules, type NuxtPageLike } from '../src/pages';

// the paths Nuxt gives to files: [slug].vue, [...rest].vue, [[locale]]/about.vue
const paths = (pages: NuxtPageLike[]): string[] => pages.map(({ path }) => path).sort();
const at = (pages: NuxtPageLike[], path: string): NuxtPageLike | undefined =>
  pages.find((page) => page.path === path);

describe('addLanguagePaths', () => {
  it('gives every page its address in each language, whatever its shape', () => {
    const pages: NuxtPageLike[] = [
      { path: '/' },
      { path: '/about' },
      { path: '/blog/:slug()' },
      { path: '/:rest(.*)*' },
    ];
    addLanguagePaths(pages, ['es', 'pt']);
    expect(paths(pages)).toEqual([
      '/',
      '/:rest(.*)*',
      '/about',
      '/blog/:slug()',
      '/es',
      '/es/:rest(.*)*',
      '/es/about',
      '/es/blog/:slug()',
      '/pt',
      '/pt/:rest(.*)*',
      '/pt/about',
      '/pt/blog/:slug()',
    ]);
  });

  it('copies the page whole, under a name of its own: the router drops a repeated one', () => {
    const about = { path: '/about', name: 'about', file: '/app/about.vue', meta: { layout: 'x' } };
    const pages: NuxtPageLike[] = [about, { path: '/plain' }];
    addLanguagePaths(pages, ['es']);
    expect(at(pages, '/es/about')).toEqual({ ...about, path: '/es/about', name: 'about___es' });
    expect(at(pages, '/es/plain')).toEqual({ path: '/es/plain' });
    expect(at(pages, '/about')).toBe(about);
  });

  it('takes the nested pages along, and prefixes the ones with an address of their own', () => {
    const pages: NuxtPageLike[] = [
      {
        path: '/shop',
        children: [
          { path: 'cart', name: 'shop-cart' },
          { path: '/basket', alias: 'bag' },
        ],
      },
    ];
    addLanguagePaths(pages, ['es']);
    expect(at(pages, '/es/shop')!.children).toEqual([
      { path: 'cart', name: 'shop-cart___es' },
      { path: '/es/basket', alias: ['bag'] },
    ]);
    expect(at(pages, '/shop')!.children![0]).toEqual({ path: 'cart', name: 'shop-cart' });
  });

  it('keeps each alias and redirect inside the language', () => {
    const pages: NuxtPageLike[] = [
      { path: '/about', name: 'about', alias: '/who' },
      { path: '/help', alias: ['/faq', '/'] },
      { path: '/old', redirect: '/about' },
      { path: '/named', redirect: { name: 'about', query: { from: 'old' } } },
      { path: '/object', redirect: { path: '/about' } },
      { path: '/elsewhere', redirect: { name: 'made-at-runtime' } },
    ];
    addLanguagePaths(pages, ['es']);
    expect(at(pages, '/es/about')!.alias).toEqual(['/es/who']);
    expect(at(pages, '/es/help')!.alias).toEqual(['/es/faq', '/es']);
    expect(at(pages, '/es/old')!.redirect).toBe('/es/about');
    expect(at(pages, '/es/named')!.redirect).toEqual({
      name: 'about___es',
      query: { from: 'old' },
    });
    expect(at(pages, '/es/object')!.redirect).toEqual({ path: '/es/about' });
    // a route this module did not copy has no other name
    expect(at(pages, '/es/elsewhere')!.redirect).toEqual({ name: 'made-at-runtime' });
  });

  it('leaves an address the app already answers, with a page or with an alias', () => {
    const own = { path: '/es/about', name: 'mine' };
    const pages: NuxtPageLike[] = [
      { path: '/' },
      { path: '/about' },
      own,
      { path: '/contact' },
      { path: '/write', alias: '/es/contact' },
    ];
    addLanguagePaths(pages, ['es']);
    expect(paths(pages)).toEqual([
      '/',
      '/about',
      '/contact',
      '/es',
      '/es/about',
      '/es/write',
      '/write',
    ]);
    expect(at(pages, '/es/about')).toBe(own);
    expect(at(pages, '/es/write')!.alias).toEqual([]);
  });

  it.each([
    ['[[locale]]', ['/:locale()?', '/:locale()?/about']],
    [
      '[lang], with a front door and a page for what is missing',
      ['/', '/:lang()', '/:lang()/about', '/:rest(.*)*'],
    ],
    ['a segment of another name that holds the home page', ['/:region()', '/:region()/about']],
  ])('touches nothing in an app with its own language folder: %s', (_, own) => {
    const pages: NuxtPageLike[] = own.map((path) => ({ path }));
    addLanguagePaths(pages, ['es']);
    expect(pages).toEqual(own.map((path) => ({ path })));
  });

  it('does not take any root segment for a language folder', () => {
    const pages: NuxtPageLike[] = [{ path: '/' }, { path: '/:user()' }, { path: '/:user()/posts' }];
    addLanguagePaths(pages, ['es']);
    expect(paths(pages)).toContain('/es/:user()/posts');
  });

  it('adds nothing twice: the dev server hands the same pages over again', () => {
    const pages: NuxtPageLike[] = [{ path: '/' }, { path: '/about' }];
    addLanguagePaths(pages, ['es', 'pt']);
    const once = paths(pages);
    addLanguagePaths(pages, ['es', 'pt']);
    expect(paths(pages)).toEqual(once);
  });

  it('puts the app own pages last, so a name two copies share stays with them', () => {
    const pages: NuxtPageLike[] = [{ path: '/' }, { path: '/about' }];
    addLanguagePaths(pages, ['es']);
    expect(pages.map(({ path }) => path)).toEqual(['/es', '/es/about', '/', '/about']);
  });
});

describe('addLanguageRules', () => {
  it('guards the address of each language like the one it was written for', () => {
    const admin = { appMiddleware: 'auth', ssr: false };
    const rules: Record<string, object> = { '/': { prerender: true }, '/admin/**': admin };
    addLanguageRules(rules, ['es', 'pt']);
    expect(rules).toEqual({
      '/': { prerender: true },
      '/admin/**': admin,
      '/es': { prerender: true },
      '/es/admin/**': admin,
      '/pt': { prerender: true },
      '/pt/admin/**': admin,
    });
  });

  it('keeps a redirect inside the language, and leaves one that goes out', () => {
    const rules: Record<string, object> = {
      '/old': { redirect: '/new' },
      '/moved': { redirect: { to: '/new', statusCode: 301 } },
      '/out': { redirect: 'https://example.com/new' },
      '/cdn': { redirect: '//cdn.example.com/new' },
    };
    addLanguageRules(rules, ['es']);
    expect(rules['/es/old']).toEqual({ redirect: '/es/new' });
    expect(rules['/es/moved']).toEqual({ redirect: { to: '/es/new', statusCode: 301 } });
    expect(rules['/es/out']).toEqual({ redirect: 'https://example.com/new' });
    expect(rules['/es/cdn']).toEqual({ redirect: '//cdn.example.com/new' });
  });

  it('copies nothing that already covers every language, is no page, or the app wrote itself', () => {
    const rules: Record<string, object> = {
      '/**': { headers: {} },
      '/api/**': { cors: true },
      '/_nuxt/**': { headers: {} },
      '/es/blog/**': { isr: 10 },
      '/blog/**': { isr: 60 },
      '/proxied/**': { proxy: 'https://example.com/**' },
    };
    const before = structuredClone(rules);
    addLanguageRules(rules, ['es']);
    expect(rules).toEqual(before);
  });
});
