import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import picomatch from 'picomatch';
import { glob } from 'tinyglobby';
import {
  alternateLinks,
  flatten,
  type MessageTree,
  type RichLink,
  type TrailingSlash,
} from 'verbaly';
import { emptyCatalog, loadCatalogs } from '../catalog/catalog';
import { extractProject } from '../scan/extract';
import type { Scope } from '../scan/scopes';
import { shippedCatalogs } from '../scan/sync';
import type { RedirectConfig, ResolvedConfig } from '../config/config';
import { counted, trimTrailingSlashes } from '../util/text';
import {
  escapeAttr,
  localeInstance,
  normalizeBase,
  publicPath,
  renderHtml,
  type Alternate,
  type RedirectScript,
} from './render';
import { relativePath } from '../util/path';

export interface RenderSiteOptions {
  site?: string;
  locales?: string[];
  attribute?: string;
  richTags?: string[];
  richLinks?: Record<string, RichLink>;
  base?: string;
  baseUrl?: string;
  hreflang?: boolean;
  exclude?: string[];
  sitemap?: boolean | string;
  redirect?: boolean | RedirectConfig;
  clean?: boolean;
}

export interface RenderSiteResult {
  files: number;
  locales: string[];
  missing: Record<string, string[]>;
  untranslatedHead: string[];
  // pages in a folder named like the source locale: no mirror of anything, and never mirrored
  sourceFolder?: { folder: string; pages: number };
}

const TITLE_TAG = /<title\b([^>]*)>/i;
const REFRESH_META = /<meta\b[^>]*http-equiv\s*=\s*["']?refresh/i;

const NOINDEX_META = /<meta\b[^>]*name\s*=\s*["']?robots["']?[^>]*content\s*=\s*["'][^"']*noindex/i;

// the mirror still publishes these, they are simply never search results
function isIndexable(html: string): boolean {
  return !REFRESH_META.test(html) && !NOINDEX_META.test(html);
}

// every quoted run, tried at each quote: a regex or a comment before it cannot hide the next one
const STRING_LITERAL = /(?=(["'`])([^"'`\\\n]{1,200})\1)/g;
// enough messages to tell a catalog chunk from code, and few enough to read thirty chunks fast
const SAMPLE = 64;

// a chunk that holds most of one language's messages, or names most keys, is a catalog
function isCatalogChunk(
  code: string,
  catalogs: Record<string, Record<string, string>>,
  keys: string[],
  literals: Set<string>,
): boolean {
  const holdsMessages = Object.values(catalogs).some((catalog) => {
    const sample = Object.values(catalog)
      .filter((message) => message.length >= 4)
      .slice(0, SAMPLE)
      .map((message) => JSON.stringify(message).slice(1, -1));
    return sample.filter((text) => code.includes(text)).length * 2 > sample.length;
  });
  const namesMost =
    keys.length >= 10 && keys.filter((key) => literals.has(key)).length * 2 > keys.length;
  return holdsMessages || namesMost;
}

// the keys the built JavaScript names as plain strings, outside the chunks that carry a catalog
export function namedByClientCode(
  scripts: string[],
  catalogs: Record<string, Record<string, string>>,
  keys: string[],
  scopes: readonly Scope[] = [],
): Set<string> {
  const named = new Set<string>();
  const all = new Set<string>();
  const chunks: string[] = [];
  for (const code of scripts) {
    const literals = new Set([...code.matchAll(STRING_LITERAL)].map((m) => m[2]!));
    if (isCatalogChunk(code, catalogs, keys, literals)) continue;
    for (const key of keys) if (literals.has(key)) named.add(key);
    if (scopes.length === 0) continue;
    for (const literal of literals) all.add(literal);
    chunks.push(code);
  }
  // as text and not as a literal: a minifier folds a prefix into the template it ends up in
  const ships = (prefix: string): boolean => chunks.some((code) => code.includes(prefix));
  // scoped(t, 'nav') and p('home') name nav.home in two strings, which may sit in two chunks
  for (const { prefix, asks = [] } of scopes) {
    if (prefix !== undefined && !ships(prefix)) continue;
    for (const key of keys) {
      if (prefix === undefined) {
        const rest = asks.find((ask) => key.endsWith(`.${ask}`) && all.has(ask));
        if (rest && ships(key.slice(0, -rest.length - 1))) named.add(key);
      } else if (key.startsWith(`${prefix}.`) && all.has(key.slice(prefix.length + 1))) {
        named.add(key);
      }
    }
  }
  return named;
}

// a <title> with no key ships the source language everywhere, and it is most of a search result
function headIsBound(html: string, attr: string): boolean {
  // a page that only redirects is never a search result, so its title is nobody's to translate
  if (REFRESH_META.test(html)) return true;
  const title = TITLE_TAG.exec(html);
  return title ? title[1]!.includes(attr) : true;
}

// the built JavaScript of the site, outside the trees the mirror writes, against every catalog
async function clientCodeKeys(
  site: string,
  locales: string[],
  catalogs: Record<string, MessageTree>,
  sourceLocale: string,
  scopes: Scope[],
): Promise<string[]> {
  const files = await glob('**/*.{js,mjs}', {
    cwd: site,
    absolute: true,
    ignore: locales.map((locale) => `${locale}/**`),
  });
  const scripts = files.sort().map((file) => readFileSync(file, 'utf8'));
  const flat = emptyCatalog<Record<string, string>>();
  for (const [locale, catalog] of Object.entries(catalogs)) flat[locale] = flatten(catalog);
  return [...namedByClientCode(scripts, flat, Object.keys(flat[sourceLocale] ?? {}), scopes)];
}

// mirrors the built site per locale: dist/index.html → dist/<locale>/index.html
export async function renderSite(
  cfg: ResolvedConfig,
  options: RenderSiteOptions = {},
): Promise<RenderSiteResult> {
  const site = join(cfg.root, options.site ?? cfg.render.site ?? 'dist');
  const locales = options.locales ?? cfg.locales;
  const attribute = options.attribute ?? cfg.render.attribute;
  const base = normalizeBase(options.base ?? cfg.render.base);
  const wantedUrl = options.baseUrl ?? cfg.render.baseUrl;
  const baseUrl = typeof wantedUrl === 'string' ? trimTrailingSlashes(wantedUrl) : undefined;
  const wantHreflang = (options.hreflang ?? cfg.render.hreflang ?? true) && baseUrl !== undefined;
  // the escape hatch for a page that is indexable and still not ours to list
  const patterns = options.exclude ?? cfg.render.exclude ?? [];
  const excluded = patterns.length > 0 ? picomatch(patterns) : () => false;
  const sitemap = options.sitemap ?? cfg.render.sitemap ?? false;
  const wantSitemap = sitemap !== false && baseUrl !== undefined;
  const clean = options.clean ?? cfg.render.clean ?? false;
  const wanted = options.redirect ?? cfg.render.redirect ?? false;
  const redirect = wanted === false ? undefined : wanted === true ? {} : wanted;
  const script: RedirectScript | undefined = redirect && {
    locales,
    sourceLocale: cfg.sourceLocale,
    base,
    storageKey: redirect.storageKey,
    trailingSlash: cfg.trailingSlash,
  };
  // the text the build ships, or the pre-filled page and the runtime that repaints it disagree
  const registry = await extractProject(cfg);
  const catalogs = shippedCatalogs(cfg, loadCatalogs(cfg), registry);
  // one runtime per locale for the whole run: rebuilding it per page reflattened every catalog
  const instances = new Map(
    locales.map((locale) => [
      locale,
      localeInstance(catalogs, locale, cfg.sourceLocale, cfg.timeZone),
    ]),
  );

  if (clean) {
    for (const locale of locales) {
      if (locale !== cfg.sourceLocale) rmSync(join(site, locale), { recursive: true, force: true });
    }
  }

  // sorted: each file system lists in its own order, and the same build must write the same bytes
  const files = (
    await glob('**/*.html', {
      cwd: site,
      absolute: true,
      ignore: locales.map((locale) => `${locale}/**`),
    })
  ).sort();

  // every page the mirror will hold, so a link into one of them can keep the visitor inside
  const pages = new Set(files.map((file) => publicPath(relativePath(site, file))));

  // read once for the whole site: what the client code may ask for travels with every page
  const inline = cfg.render.inlineCatalog === true;
  const clientKeys = inline
    ? await clientCodeKeys(site, locales, catalogs, cfg.sourceLocale, registry.scopes())
    : [];

  const unfilled = emptyCatalog<Set<string>>();
  const untranslatedHead: string[] = [];
  const urls: Array<{ rel: string; alternates: Alternate[] }> = [];
  for (const file of files) {
    const html = readFileSync(file, 'utf8');
    const rel = relativePath(site, file);
    // one locale is not a mirror, so there is no second title for this one to disagree with
    if (locales.length > 1 && !headIsBound(html, attribute ?? 'data-verbaly')) {
      untranslatedHead.push(rel);
    }
    const alternates = wantHreflang
      ? pageAlternates(baseUrl!, rel, locales, cfg.sourceLocale, cfg.trailingSlash)
      : [];
    if (wantHreflang && isIndexable(html) && !excluded(rel)) urls.push({ rel, alternates });
    // only the source tree carries it: the mirror page a visitor reaches is already the answer
    const routed = script && (redirect!.on === 'all' || rel === 'index.html');
    for (const locale of locales) {
      const result = renderHtml(html, {
        locale,
        instance: instances.get(locale)!,
        sourceLocale: cfg.sourceLocale,
        attribute,
        richTags: options.richTags,
        richLinks: options.richLinks ?? cfg.render.links,
        alternates,
        mirror:
          locale === cfg.sourceLocale
            ? undefined
            : { prefix: `/${locale}`, base, pages, trailingSlash: cfg.trailingSlash },
        redirect: routed && locale === cfg.sourceLocale ? script : undefined,
        inlineCatalog: inline,
        clientKeys,
      });
      for (const key of result.missing) (unfilled[locale] ??= new Set()).add(key);
      const out = locale === cfg.sourceLocale ? file : join(site, locale, rel);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, result.html);
    }
  }

  if (wantSitemap && urls.length) {
    const name = typeof sitemap === 'string' ? sitemap : 'sitemap-i18n.xml';
    writeFileSync(join(site, name), buildSitemap(urls));
  }

  const missing = emptyCatalog<string[]>();
  for (const [locale, keys] of Object.entries(unfilled)) missing[locale] = [...keys];
  const result: RenderSiteResult = {
    files: files.length,
    locales: [...locales],
    missing,
    untranslatedHead,
  };
  // /en/ would read as the source with a prefix, a url this mirror never writes: say it, once
  const own = join(site, cfg.sourceLocale);
  const left = (await glob('**/*.html', { cwd: own })).length;
  if (left > 0) result.sourceFolder = { folder: relativePath(cfg.root, own), pages: left };
  return result;
}

// the cli and @verbaly/astro both run the mirror, so what it warns about is written once
export function formatRenderWarnings(result: RenderSiteResult, sourceLocale: string): string[] {
  const lines: string[] = [];
  for (const [locale, keys] of Object.entries(result.missing)) {
    lines.push(`  ${locale}: ${counted(keys.length, 'key')} not pre-filled: ${keys.join(', ')}`);
  }
  if (result.untranslatedHead.length > 0) {
    lines.push(
      `  ${counted(result.untranslatedHead.length, 'page')} of ${result.files} ship the same <title> in every locale (${result.untranslatedHead[0]}), so search results read in ${sourceLocale}`,
      `    fix: bind the head too, <title data-verbaly="key"> and a meta through data-verbaly-attr`,
    );
  }
  if (result.sourceFolder) {
    const { folder, pages } = result.sourceFolder;
    lines.push(
      `  ${folder}/ is named like your source locale, so render does not mirror it (${counted(pages, 'page')})`,
      `    fix: rename the folder if those pages are content, or delete it if an older run left it`,
    );
  }
  return lines;
}

// request path of a built page path (index.html → directory URL)
function pagePath(rel: string): string {
  const path = rel.replace(/(^|\/)index\.html$/, '$1');
  return path ? `/${path}` : '/';
}

// reciprocal hreflang set for one page, from core: an SSR head has to write the same one
function pageAlternates(
  baseUrl: string,
  rel: string,
  locales: string[],
  sourceLocale: string,
  trailingSlash: TrailingSlash | undefined,
): Alternate[] {
  return alternateLinks({
    supported: locales,
    sourceLocale,
    path: pagePath(rel),
    routing: 'prefix-except-source',
    baseUrl,
    trailingSlash,
  });
}

function buildSitemap(urls: Array<{ rel: string; alternates: Alternate[] }>): string {
  const body = urls
    .flatMap(({ alternates }) => {
      const alts = alternates
        .map(
          (a) =>
            `<xhtml:link rel="alternate" hreflang="${escapeAttr(a.hreflang)}" href="${escapeAttr(a.href)}"/>`,
        )
        .join('');
      return alternates
        .filter((a) => a.hreflang !== 'x-default')
        .map((self) => `<url><loc>${escapeAttr(self.href)}</loc>${alts}</url>`);
    })
    .join('');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">${body}</urlset>\n`;
}
