import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindDom, createVerbaly, localePath, resolveLocale, type Verbaly } from 'verbaly';
import { clientCatalogs } from '../src/emit/bundle';
import { loadCatalogs } from '../src/catalog/catalog';
import { generateLocaleModule, HOT_MESSAGES } from '../src/emit/codegen';
import { clientModules } from '../src/emit/plugin';
import { resolveConfig, type ResolvedConfig, type VerbalyConfig } from '../src/config/config';
import { renderSite } from '../src/emit/site';

// end to end: build a site and walk a visitor through the mirror, because the units add up here
const CATALOGS = {
  en: { title: 'Documentation', intro: 'Read the <docs>guide</docs>' },
  es: { title: 'Documentación', intro: 'Lee la <docs>guía</docs>' },
  pt: { title: 'Documentação', intro: 'Leia o <docs>guia</docs>' },
};

const SUPPORTED = ['en', 'es', 'pt'];
const PAGE =
  '<html lang="en"><body><h1 data-verbaly="title">Documentation</h1>' +
  '<p data-verbaly="intro" data-verbaly-rich>Read the <a href="/docs">guide</a></p>' +
  '<a href="/docs">docs</a><a href="/app.js">asset</a></body></html>';

async function buildSite(): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'verbaly-journey-'));
  mkdirSync(join(root, 'locales'), { recursive: true });
  mkdirSync(join(root, 'dist', 'docs'), { recursive: true });
  for (const [locale, catalog] of Object.entries(CATALOGS)) {
    writeFileSync(join(root, 'locales', `${locale}.json`), JSON.stringify(catalog));
  }
  writeFileSync(join(root, 'dist', 'index.html'), PAGE);
  writeFileSync(join(root, 'dist', 'docs', 'index.html'), PAGE);
  await renderSite(resolveConfig({ root, sourceLocale: 'en' }), {
    richLinks: { docs: '/docs' },
  });
  return root;
}

// a visitor arriving at a page of the mirror, with a browser that asks for something else
function visit(html: string, url: string): { pathname: string } {
  document.body.innerHTML = html.slice(html.indexOf('<body>') + 6, html.indexOf('</body>'));
  document.documentElement.lang = /<html lang="([^"]+)"/.exec(html)?.[1] ?? '';
  return { pathname: new URL(url, 'https://x.dev').pathname };
}

// the instance a consumer builds: source catalog inline, every other locale lazy
function instanceFor(locale: string): { instance: Verbaly; land: () => void } {
  let land = (): void => {};
  const instance = createVerbaly({
    locale,
    fallback: 'en',
    messages: { en: CATALOGS.en },
    loaders: {
      es: () => new Promise((resolve) => (land = () => resolve(CATALOGS.es))),
      pt: () => new Promise((resolve) => (land = () => resolve(CATALOGS.pt))),
    },
  });
  return { instance: instance as Verbaly, land };
}

let root: string;
const read = (...parts: string[]): string => readFileSync(join(root, 'dist', ...parts), 'utf8');

describe('a visitor walking through the mirror', () => {
  beforeEach(async () => {
    root ??= await buildSite();
    document.documentElement.lang = '';
  });

  it('is served html already in its language, with lang and dir set', () => {
    const html = read('es', 'index.html');
    expect(html).toContain('<html lang="es" dir="ltr">');
    expect(html).toContain('>Documentación<');
    // a link a message renders keeps the visitor inside, like one the author wrote
    expect(html).toContain('Lee la <a href="/es/docs">guía</a>');
  });

  it('learns its locale from the url, over a browser that asks for something else', () => {
    const page = visit(read('es', 'index.html'), 'https://x.dev/es/');
    expect(resolveLocale({ supported: SUPPORTED, fallback: 'en', path: page.pathname })).toBe('es');
  });

  it('never sees the source locale while the catalog travels', async () => {
    const page = visit(read('es', 'index.html'), 'https://x.dev/es/');
    const locale = resolveLocale({ supported: SUPPORTED, fallback: 'en', path: page.pathname });
    const { instance, land } = instanceFor(locale);
    const unbind = bindDom(instance, { richLinks: { docs: '/docs' } });
    expect(document.querySelector('h1')!.textContent).toBe('Documentación');
    void instance.loadLocale(locale);
    land();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.querySelector('h1')!.textContent).toBe('Documentación');
    unbind();
  });

  it('and the runtime lands on exactly what was pre-rendered', async () => {
    const html = read('es', 'index.html');
    visit(html, 'https://x.dev/es/');
    const { instance, land } = instanceFor('es');
    void instance.loadLocale('es');
    land();
    await new Promise((resolve) => setTimeout(resolve, 0));
    const unbind = bindDom(instance, { richLinks: { docs: '/docs' } });
    const hydrated = document.querySelector('p')!.innerHTML;
    unbind();
    expect(html).toContain(hydrated);
  });

  it('stays in the mirror when it follows a link, and assets do not move', () => {
    const html = read('es', 'index.html');
    expect(html).toContain('<a href="/es/docs">docs</a>');
    expect(html).toContain('<a href="/app.js">asset</a>');
  });

  it('finds the same page of another mirror when it switches language', () => {
    const there = localePath('pt', {
      supported: SUPPORTED,
      sourceLocale: 'en',
      path: '/es/docs',
    });
    expect(there).toBe('/pt/docs');
    expect(read('pt', 'docs', 'index.html')).toContain('>Documentação<');
  });

  it('and switching back to the source locale leaves the prefix behind', () => {
    expect(localePath('en', { supported: SUPPORTED, sourceLocale: 'en', path: '/es/docs' })).toBe(
      '/docs',
    );
    expect(read('index.html')).toContain('>Documentation<');
  });

  it('is warned when the page and the instance disagree, which is the only way to still flash', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    visit(read('es', 'index.html'), 'https://x.dev/es/');
    const { instance } = instanceFor('en');
    const unbind = bindDom(instance);
    expect(warn.mock.calls[0]![0]).toContain('<html lang="es"> and this instance is in "en"');
    unbind();
    warn.mockRestore();
  });
});

const CORE_SRC = join(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  'core',
  'src',
  'index.ts',
);

const sites: string[] = [];
afterAll(() => {
  for (const site of sites) rmSync(site, { recursive: true, force: true });
});

// an Astro site with the ClientRouter: one virtual:verbaly per page tree, a binding that lives on
interface VirtualModule {
  createRequestInstance(locale: string): Promise<Verbaly>;
  verbaly: Verbaly;
  setLocale(locale: string): Promise<void>;
}

const CHANGELOG = {
  en: {
    title: 'Documentation',
    'rel.v1': 'First release',
    'rel.when': 'Out on {d:date/long}',
    'nav.more': 'More',
  },
  es: {
    title: 'Documentación',
    'rel.v1': 'Primera versión',
    'rel.when': 'Sale el {d:date/long}',
    'nav.more': 'Más',
  },
};
const CHANGELOG_PAGE =
  '<html lang="en"><head><title>Changelog</title></head><body>' +
  '<h1 data-verbaly="title">Documentation</h1>' +
  '<p data-verbaly="rel.v1">First release</p>' +
  '<time data-verbaly="rel.when" data-verbaly-args=\'{"d":"2026-01-02"}\'></time></body></html>';

// the page as a browser opens it, head included, before the module that reads it runs
function open(html: string, path: string): void {
  history.replaceState(null, '', path);
  const start = html.indexOf('>', html.indexOf('<html')) + 1;
  document.documentElement.innerHTML = html.slice(start, html.lastIndexOf('</html>'));
  document.documentElement.lang = /<html lang="([^"]+)"/.exec(html)?.[1] ?? '';
}

// a later test must not start on the url the last one opened, nor in the language it chose
afterEach(() => {
  history.replaceState(null, '', '/');
  localStorage.clear();
});

// which locale modules the bundle evaluated: a catalog never asked for is never run
const evaluated = (): string[] => (globalThis as { verbalyLoaded?: string[] }).verbalyLoaded ?? [];

async function astroSite(
  config: VerbalyConfig = {},
  landing?: { file: string[]; path: string; target?: 'browser' },
): Promise<{ read: typeof read; mod: VirtualModule }> {
  const site = mkdtempSync(join(tmpdir(), 'verbaly-swap-'));
  sites.push(site);
  // the host is read from the project, as every command reads it: no option names it
  writeFileSync(join(site, 'package.json'), JSON.stringify({ dependencies: { astro: '^7.3.0' } }));
  mkdirSync(join(site, 'locales'));
  mkdirSync(join(site, 'dist'));
  for (const [locale, catalog] of Object.entries(CHANGELOG)) {
    writeFileSync(join(site, 'locales', `${locale}.json`), JSON.stringify(catalog));
  }
  writeFileSync(join(site, 'dist', 'index.html'), CHANGELOG_PAGE);
  const cfg = resolveConfig({
    root: site,
    sourceLocale: 'en',
    routing: 'prefix-except-source',
    ...config,
  });
  await renderSite(cfg);
  const readSite: typeof read = (...parts) => readFileSync(join(site, 'dist', ...parts), 'utf8');
  if (landing) open(readSite(...landing.file), landing.path);
  return {
    read: readSite,
    mod: await runModule<VirtualModule>(cfg, landing?.target),
  };
}

// what the vite plugin serves as verbaly/app, its locale modules as files, run in this document
async function runModule<M>(
  cfg: ResolvedConfig,
  target?: 'browser',
  hot = false,
  // runs at the top of every translated module
  top = '',
): Promise<M> {
  const client = clientCatalogs(cfg, loadCatalogs(cfg));
  const out = join(cfg.root, 'module');
  mkdirSync(out);
  (globalThis as { verbalyLoaded?: string[] }).verbalyLoaded = [];
  for (const locale of cfg.locales) {
    const mark = `globalThis.verbalyLoaded.push(${JSON.stringify(locale)});\n`;
    const first = locale === cfg.sourceLocale ? '' : top;
    const code = first + mark + generateLocaleModule(client[locale] ?? {});
    writeFileSync(join(out, `${locale}.js`), code);
  }
  // the one door to what a browser gets, so the formats a page carries are decided as in a build
  const modules = clientModules(cfg, loadCatalogs(cfg), {
    localeImport: (locale) => `./${locale}.js`,
    formatsImport: './formats.js',
    target,
    hot,
  });
  const code = modules.runtime();
  writeFileSync(join(out, 'formats.js'), modules.formats());
  writeFileSync(join(out, 'index.js'), code);
  // bundled as a browser gets it, lazy locales included
  const bundle = await build({
    entryPoints: [join(out, 'index.js')],
    bundle: true,
    format: 'iife',
    globalName: 'virtualVerbaly',
    platform: 'browser',
    write: false,
    alias: { verbaly: CORE_SRC },
    define: { 'import.meta.hot': hot ? 'globalThis.verbalyHot' : 'undefined' },
  });
  return new Function(`${bundle.outputFiles[0]!.text}\nreturn virtualVerbaly;`)() as M;
}

// the ClientRouter: before-swap with the next document, then the body changes under the binding
function swap(html: string, url: string): void {
  const incoming = new DOMParser().parseFromString(html, 'text/html');
  const event = Object.assign(new Event('astro:before-swap'), {
    to: new URL(url, 'https://x.dev'),
    newDocument: incoming,
  });
  document.dispatchEvent(event);
  document.documentElement.lang = incoming.documentElement.lang;
  document.body.replaceWith(document.adoptNode(incoming.body));
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
const shown = (selector: string): string => document.querySelector(selector)!.textContent ?? '';

describe('a visitor who comes back to an app that keeps one address', () => {
  async function comeBack(choice?: string, top = ''): Promise<VirtualModule> {
    document.documentElement.lang = 'en';
    localStorage.clear();
    if (choice) localStorage.setItem('verbaly-locale', choice);
    const root = mkdtempSync(join(tmpdir(), 'verbaly-app-'));
    mkdirSync(join(root, 'locales'));
    for (const [locale, catalog] of Object.entries(CATALOGS)) {
      writeFileSync(join(root, 'locales', `${locale}.json`), JSON.stringify(catalog));
    }
    return runModule<VirtualModule>(
      resolveConfig({ root, sourceLocale: 'en' }),
      undefined,
      false,
      top,
    );
  }
  const loaded = () => (globalThis as { verbalyLoaded?: string[] }).verbalyLoaded;

  it('reads it in the language they chose, with nothing written in the app', async () => {
    const mod = await comeBack('es');
    await settle();
    expect(mod.verbaly.t('title')).toBe('Documentación');
    expect(document.documentElement.lang).toBe('es');
  });

  it('starts as the page arrived, and changes when the words are here', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mod = await comeBack('es');
    // what a server wrote in the source, or a page bound now, still matches
    expect(mod.verbaly.locale).toBe('en');
    document.body.innerHTML = '<h1 data-verbaly="title">Documentation</h1>';
    const unbind = bindDom(mod.verbaly, { root: document });
    expect(warn).not.toHaveBeenCalled();
    await settle();
    expect(shown('h1')).toBe('Documentación');
    unbind();
    warn.mockRestore();
  });

  it('reads the source when they chose nothing, whatever their browser speaks', async () => {
    const languages = vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['es']);
    const mod = await comeBack();
    await settle();
    expect(mod.verbaly.locale).toBe('en');
    expect(loaded()).toEqual(['en']);
    languages.mockRestore();
  });

  it('forgets a language the app no longer has', async () => {
    const mod = await comeBack('fr');
    await settle();
    expect(mod.verbaly.locale).toBe('en');
    expect(document.documentElement.lang).toBe('en');
  });

  it('gives way to an app that picks the language itself', async () => {
    const mod = await comeBack('es');
    await mod.setLocale('pt');
    await settle();
    expect(mod.verbaly.t('title')).toBe('Documentação');
    expect(document.documentElement.lang).toBe('pt');
    // the source too, which moves nothing and is a decision all the same
    const source = await comeBack('es');
    await source.setLocale('en');
    await settle();
    expect(source.verbaly.locale).toBe('en');
  });

  it('leaves lang alone in an app that makes its own instance, mounted later or not', async () => {
    const mod = await comeBack('es');
    const own = await mod.createRequestInstance('pt');
    await settle();
    expect(own.locale).toBe('pt');
    expect(mod.verbaly.locale).toBe('en');
    expect(document.documentElement.lang).toBe('en');
  });

  it('says so when the language they chose cannot load', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const broken = (globalThis as { verbalyBroken?: boolean }).verbalyBroken;
    (globalThis as { verbalyBroken?: boolean }).verbalyBroken = true;
    const mod = await comeBack('es', 'if (globalThis.verbalyBroken) throw new Error("404");\n');
    await settle();
    (globalThis as { verbalyBroken?: boolean }).verbalyBroken = broken;
    expect(mod.verbaly.locale).toBe('en');
    expect(warn.mock.calls.flat().join()).toContain('failed to load catalog for "es"');
    warn.mockRestore();
  });

  it('stays in the source when the visitor picks it while the saved one is loading', async () => {
    const control = await comeBack('es');
    // what the setter of useLocale calls, on the instance and not on the module
    const choose = (control.verbaly as unknown as Record<symbol, (to: string) => Promise<void>>)[
      Symbol.for('verbaly.switch')
    ]!;
    await choose('en');
    await settle();
    expect(control.verbaly.locale).toBe('en');
    const direct = await comeBack('es');
    direct.verbaly.setLocale('en');
    await settle();
    expect(direct.verbaly.locale).toBe('en');
  });

  it('leaves the page to the provider that put its own instance on it', async () => {
    const page = globalThis as Record<symbol, unknown>;
    const mod = await comeBack('es');
    page[Symbol.for('verbaly.page')] = [createVerbaly({ locale: 'en', messages: CATALOGS })];
    await settle();
    expect(document.documentElement.lang).toBe('en');
    expect(mod.verbaly.locale).toBe('en');
    delete page[Symbol.for('verbaly.page')];
  });
});

describe('a visitor whose client router swaps the page under a live binding', () => {
  it('leaves a translated page for the source one and reads it in the source language', async () => {
    const { read, mod } = await astroSite();
    visit(read('es', 'index.html'), 'https://x.dev/es/');
    await mod.setLocale('es');
    const unbind = bindDom(mod.verbaly, { root: document });
    expect(shown('h1')).toBe('Documentación');

    swap(read('index.html'), '/');
    await settle();
    expect(mod.verbaly.locale).toBe('en');
    expect(shown('h1')).toBe('Documentation');
    unbind();
  });

  it('leaves the source page for a translated one before that catalog has landed', async () => {
    const { read, mod } = await astroSite();
    visit(read('index.html'), 'https://x.dev/');
    await mod.setLocale('en');
    const unbind = bindDom(mod.verbaly, { root: document });

    swap(read('es', 'index.html'), '/es/');
    // the mirror already wrote it in Spanish, and the source catalog must not paint over it
    expect(shown('h1')).toBe('Documentación');
    await settle();
    await settle();
    expect(mod.verbaly.locale).toBe('es');
    expect(shown('h1')).toBe('Documentación');
    expect(shown('p')).toBe('Primera versión');
    unbind();
  });

  it('lands on the source page with the group the client never gets, and no warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { mod } = await astroSite(
      { render: { inlineCatalog: true }, bundle: { exclude: ['rel'] } },
      { file: ['index.html'], path: '/' },
    );
    await mod.setLocale('en');
    const unbind = bindDom(mod.verbaly, { root: document });
    await settle();
    expect(shown('p')).toBe('First release');
    expect(warn.mock.calls.flat().join('\n')).not.toContain('kept the pre-rendered text');
    // the same as on a translated page: code on it reads the group the page carries
    expect(mod.verbaly.t('rel.v1')).toBe('First release');
    unbind();
    warn.mockRestore();
  });

  it('keeps a group the client never gets in the language of the page it lands on', async () => {
    // verbaly-web's /changelog: the release notes are build-only, each page carries its own slice
    const { read, mod } = await astroSite({
      render: { inlineCatalog: true },
      bundle: { exclude: ['rel'] },
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    visit(read('es', 'index.html'), 'https://x.dev/es/');
    await mod.setLocale('es');
    const unbind = bindDom(mod.verbaly, { root: document });

    swap(read('index.html'), '/');
    await settle();
    expect(shown('h1')).toBe('Documentation');
    expect(shown('p')).toBe('First release');

    swap(read('es', 'index.html'), '/es/');
    await settle();
    expect(shown('p')).toBe('Primera versión');
    // the page's own slice was adopted, so code on it reads the group the client never got
    expect(mod.verbaly.t('rel.v1')).toBe('Primera versión');
    unbind();
    warn.mockRestore();
  });
});

// the first page is read as every page the router swaps in: in the language of its address
describe('a visitor who opens a page of the mirror that carries no slice', () => {
  it('keeps it in its language with bindDom alone, before and after its catalog lands', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { mod } = await astroSite({}, { file: ['es', 'index.html'], path: '/es/' });
    const unbind = bindDom(mod.verbaly, { root: document });
    expect(shown('h1')).toBe('Documentación');
    await settle();
    await settle();
    expect(mod.verbaly.locale).toBe('es');
    expect(shown('h1')).toBe('Documentación');
    expect(mod.verbaly.t('nav.more')).toBe('Más');
    expect(warn).not.toHaveBeenCalled();
    unbind();
    warn.mockRestore();
  });

  it('reads the source page in the source language, and fetches no other catalog', async () => {
    const { mod } = await astroSite({}, { file: ['index.html'], path: '/' });
    const unbind = bindDom(mod.verbaly, { root: document });
    await settle();
    expect(shown('h1')).toBe('Documentation');
    expect(evaluated()).toEqual(['en']);
    unbind();
  });

  it('reads it under the base the site is served from', async () => {
    const page = { file: ['es', 'index.html'], path: '/docs/es/' };
    const { mod } = await astroSite({ render: { base: '/docs' } }, page);
    expect(mod.verbaly.locale).toBe('es');
  });
});

// a client build whose pages carry their slices: the source catalog is a loader like the rest
describe('a site whose every page carries what it shows', () => {
  const lazy = (file: string[], path: string, config: VerbalyConfig = {}) =>
    astroSite({ render: { inlineCatalog: true }, ...config }, { file, path, target: 'browser' });

  it('paints a translated page in its language and never runs a catalog', async () => {
    const { mod } = await lazy(['es', 'index.html'], '/es/');
    const unbind = bindDom(mod.verbaly, { root: document });
    await settle();
    expect(shown('h1')).toBe('Documentación');
    expect(mod.verbaly.t('rel.v1')).toBe('Primera versión');
    expect(evaluated()).toEqual([]);
    unbind();
  });

  it('paints the source page from its own slice, with no source catalog either', async () => {
    const { mod } = await lazy(['index.html'], '/');
    const unbind = bindDom(mod.verbaly, { root: document });
    await settle();
    expect(shown('p')).toBe('First release');
    expect(evaluated()).toEqual([]);
    unbind();
  });

  it('writes a date as the page has it, also in a group the bundle left out', async () => {
    const { mod } = await lazy(['es', 'index.html'], '/es/', { bundle: { exclude: ['rel'] } });
    const written = shown('time');
    expect(written).toBe('Sale el 2 de enero de 2026');
    // at once: a text that waited for its format would show the raw date in between
    const unbind = bindDom(mod.verbaly, { root: document });
    expect(shown('time')).toBe(written);
    await settle();
    expect(shown('time')).toBe(written);
    unbind();
  });

  it('sends for the catalog when code asks for a key no page carries, quietly, then has it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { mod } = await lazy(['es', 'index.html'], '/es/');
    expect(mod.verbaly.t('nav.more')).toBe('nav.more');
    await settle();
    await settle();
    expect(mod.verbaly.t('nav.more')).toBe('Más');
    expect(evaluated()).toEqual(['es']); // the page language had it, so the source never ran
    expect(warn.mock.calls.flat().join('\n')).not.toContain('missing key');
    warn.mockRestore();
  });

  it('swaps to the source page under the ClientRouter and paints it from that page', async () => {
    const { read, mod } = await lazy(['es', 'index.html'], '/es/');
    const unbind = bindDom(mod.verbaly, { root: document });
    swap(read('index.html'), '/');
    await settle();
    expect(mod.verbaly.locale).toBe('en');
    expect(shown('p')).toBe('First release');
    expect(evaluated()).toEqual([]);
    unbind();
  });
});

// SvelteKit and Nuxt render with an instance of their own per request, never the module's
interface ProjectModule extends VirtualModule {
  createInstance(): Verbaly;
  switchLocale(locale: string, options?: object): Promise<void>;
  getLocale(): string;
  subscribe(listener: () => void): () => void;
}

const ON_PAGE = Symbol.for('verbaly.page');
const SWITCH = Symbol.for('verbaly.switch');
const page = globalThis as Record<symbol, unknown>;

async function projectModule(
  routing: 'no-prefix' | 'prefix-except-source',
  hot = false,
  render?: VerbalyConfig['render'],
): Promise<ProjectModule> {
  const site = mkdtempSync(join(tmpdir(), 'verbaly-switch-'));
  sites.push(site);
  mkdirSync(join(site, 'locales'));
  for (const [locale, catalog] of Object.entries(CHANGELOG)) {
    writeFileSync(join(site, 'locales', `${locale}.json`), JSON.stringify(catalog));
  }
  const cfg = resolveConfig({ root: site, sourceLocale: 'en', routing, render });
  return runModule<ProjectModule>(cfg, undefined, hot);
}

describe('a language control in a framework that builds the page instance itself', () => {
  // Proved able to fail by switching the module's own instance again: the page stayed in English.
  it('switches the instance it is handed, and the module keeps its own, without a prefix', async () => {
    const mod = await projectModule('no-prefix');
    const page = mod.createInstance();
    await mod.switchLocale('es', { instance: page });
    expect(page.locale).toBe('es');
    expect(page.t('title')).toBe('Documentación');
    expect(mod.verbaly.locale).toBe('en');
  });

  it('goes to the same page in the other language with a prefix, leaving the instance alone', async () => {
    const mod = await projectModule('prefix-except-source');
    const page = mod.createInstance();
    const navigate = vi.fn();
    history.replaceState(null, '', '/changelog');
    await mod.switchLocale('es', { instance: page, navigate });
    // the destination document arrives in Spanish: this one's catalog is not what it needs
    expect(navigate).toHaveBeenCalledWith('/es/changelog');
    expect(page.locale).toBe('en');
    history.replaceState(null, '', '/');
  });

  it('stays under the subpath the site is served from, which the config already names', async () => {
    const mod = await projectModule('prefix-except-source', false, { base: '/app' });
    const navigate = vi.fn();
    history.replaceState(null, '', '/app/changelog');
    await mod.switchLocale('es', { navigate });
    history.replaceState(null, '', '/app/es/changelog');
    await mod.switchLocale('en', { navigate });
    expect(navigate.mock.calls).toEqual([['/app/es/changelog'], ['/app/changelog']]);
  });

  it('falls back to the module instance when it is handed none, null included', async () => {
    const mod = await projectModule('no-prefix');
    await mod.switchLocale('es', { instance: null });
    expect(mod.verbaly.locale).toBe('es');
  });

  it('switches the instance a provider put on the page, with nothing handed to it', async () => {
    const mod = await projectModule('no-prefix');
    const shown = mod.createInstance();
    page[ON_PAGE] = [shown];
    try {
      const heard = vi.fn();
      const stop = mod.subscribe(heard);
      await mod.switchLocale('es');
      expect(shown.t('title')).toBe('Documentación');
      expect(mod.verbaly.locale).toBe('en');
      expect(mod.getLocale()).toBe('es');
      expect(heard).toHaveBeenCalled();
      stop();
      await mod.setLocale('en');
      expect(shown.locale).toBe('en');
    } finally {
      delete page[ON_PAGE];
    }
  });

  it('lets a framework say how its page switches, and hands it what the caller asked', async () => {
    const mod = await projectModule('prefix-except-source');
    const own = mod.createInstance();
    const run = vi.fn(async () => {});
    (own as unknown as Record<symbol, unknown>)[SWITCH] = run;
    await mod.switchLocale('es', { instance: own, cookie: 'lang' });
    expect(run).toHaveBeenCalledWith('es', { cookie: 'lang' });
  });
});

// what the setter of useLocale calls: the adapters know nothing of urls or cookies
describe('the switch every instance of the project carries', () => {
  type Carried = Record<symbol, (locale: string, options?: object) => Promise<void>>;
  const carried = (instance: Verbaly) => (instance as unknown as Carried)[SWITCH]!;

  it('switches in place at once and leaves the cookie a server reads', async () => {
    document.cookie = 'verbaly-locale=; path=/; max-age=0';
    const mod = await projectModule('no-prefix');
    const instance = mod.createInstance();
    void carried(instance)('es', { now: true });
    expect(instance.locale).toBe('es');
    expect(document.cookie).toContain('verbaly-locale=es');
    expect(document.documentElement.lang).toBe('es');
    await settle();
    expect(instance.t('title')).toBe('Documentación');
  });

  it('goes to the address of the other language where the url carries it', async () => {
    const mod = await projectModule('prefix-except-source');
    const navigate = vi.fn();
    history.replaceState(null, '', '/changelog');
    const instance = mod.createInstance();
    await carried(instance)('es', { now: true, navigate });
    expect(navigate).toHaveBeenCalledWith('/es/changelog');
    expect(instance.locale).toBe('en');
  });
});

// the dev server's page: its module takes over the socket what a save or a translator changed
describe('a page open while its texts change', () => {
  type Message = { messages: Record<string, Record<string, string>>; repaint: boolean };
  let hand: (message: Message) => void;

  beforeEach(() => {
    const on = (event: string, listener: typeof hand): void => {
      expect(event).toBe(HOT_MESSAGES);
      hand = listener;
    };
    (globalThis as { verbalyHot?: object }).verbalyHot = { on };
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete (globalThis as { verbalyHot?: object }).verbalyHot;
  });

  it('repaints every instance in place, and the ones it builds later start with it', async () => {
    const mod = await projectModule('no-prefix', true);
    const reload = vi.spyOn(location, 'reload').mockImplementation(() => {});
    const early = mod.createInstance();
    const painted: string[] = [];
    early.subscribe(() => painted.push(early.t('title')));
    hand({ messages: { en: { title: 'Docs', news: 'News' } }, repaint: true });
    expect(painted).toEqual(['Docs']);
    expect(mod.verbaly.t('news')).toBe('News');
    expect(mod.createInstance().t('news')).toBe('News');
    expect(reload).not.toHaveBeenCalled();
  });

  it('wins over the catalog the browser fetched before the change', async () => {
    const mod = await projectModule('no-prefix', true);
    hand({ messages: { es: { title: 'Guía' } }, repaint: true });
    const page = mod.createInstance();
    await page.loadLocale('es');
    page.setLocale('es');
    expect(page.t('title')).toBe('Guía');
    expect(page.t('rel.v1')).toBe('Primera versión');
  });

  it('starts again only where nobody repaints, and never for a text the code is bringing', async () => {
    const mod = await projectModule('no-prefix', true);
    const reload = vi.spyOn(location, 'reload').mockImplementation(() => {});
    hand({ messages: { en: { news: 'News' } }, repaint: false });
    expect(reload).not.toHaveBeenCalled();
    const stop = mod.verbaly.subscribe(() => {});
    hand({ messages: { en: { title: 'Docs' } }, repaint: true });
    expect(reload).not.toHaveBeenCalled();
    stop();
    hand({ messages: { en: { title: 'Guide' } }, repaint: true });
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
