import { LOCALE_STORAGE_KEY } from 'verbaly';
import { emptyCatalog } from '../catalog/catalog';
import type { ResolvedConfig } from '../config/config';
import { stableKey } from '../util/key';
import { isLocaleTag } from '../util/tag';
import { startsIn } from './codegen';

// a server that names in its page the files its own browser build wrote, before it can ask for them
const HOSTS = new Set<ResolvedConfig['host']>(['sveltekit', 'nuxt']);

// one text for every project, so a security policy can allow it by one hash: its data goes outside
export const ANNOUNCE_SCRIPT =
  'try{(function(s,d,l){d=JSON.parse(s.getAttribute("data-language-files"));l=d.base==null?' +
  `localStorage.getItem(${JSON.stringify(LOCALE_STORAGE_KEY)}):` +
  'location.pathname.replace(d.base,"").split("/").filter(Boolean)[0];' +
  'd.files[l].forEach(function(u){var e=document.createElement("link");' +
  'e.rel="modulepreload";e.href=u;document.head.appendChild(e)})' +
  '})(document.currentScript)}catch(e){}';

// what loadLocale asks for: the language and each wider one, but never the source, which ships
function readWith(cfg: ResolvedConfig, locale: string): string[] {
  const parts = locale.split('-');
  return parts
    .map((_, at) => parts.slice(0, parts.length - at).join('-'))
    .filter((tag) => tag !== cfg.sourceLocale && cfg.locales.includes(tag));
}

// the name says what the file holds, so two builds that never meet give a language the same one
export function languageFile(
  cfg: ResolvedConfig,
  locale: string,
  // read only for a language that gets a name
  module: () => string,
): string | undefined {
  if (!HOSTS.has(cfg.host) || locale === cfg.sourceLocale || !isLocaleTag(locale)) return undefined;
  return `${locale}-${stableKey(module())}.js`;
}

// every language a page can start in, with the files it reads; nothing where one has no file
export function filesByLanguage(
  cfg: ResolvedConfig,
  file: (locale: string) => string | undefined,
): Record<string, string[]> | undefined {
  const out = emptyCatalog<string[]>();
  for (const locale of cfg.locales) {
    if (locale === cfg.sourceLocale) continue;
    const files = readWith(cfg, locale).map(file);
    if (files.length > 0 && files.every((name) => name !== undefined)) out[locale] = files;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

const attribute = (value: string): string => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');

// after the charset, which has to come first, and before a stylesheet, which holds a script back
const PLACES = [/<meta\b[^>]{0,200}\bcharset\b[^>]{0,200}>/i, /<head\b[^>]{0,200}>/i];

// an app with no server: its page asks for the visitor's language along with its own script
export function announceLanguages(
  cfg: ResolvedConfig,
  html: string,
  url: (locale: string) => string | undefined,
): string {
  const from = startsIn(cfg, cfg.render.inlineCatalog === true);
  const files = from && filesByLanguage(cfg, url);
  const place = files && PLACES.map((at) => at.exec(html)).find(Boolean);
  if (!files || !place) return html;
  const under = cfg.render.base?.split('/').filter(Boolean).join('/');
  const base = under ? `/${under}` : '';
  const data = { files, ...(from === 'address' && { base }) };
  const tag = `<script data-language-files="${attribute(JSON.stringify(data))}">${ANNOUNCE_SCRIPT}</script>`;
  const at = place.index + place[0].length;
  return `${html.slice(0, at)}\n    ${tag}${html.slice(at)}`;
}
