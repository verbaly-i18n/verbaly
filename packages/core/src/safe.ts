import { warnOnce } from './warn';

// hrefs come from the caller, never from messages
export type RichLink = string | { href: string; target?: string; rel?: string };

// eslint-disable-next-line no-control-regex
const UNSAFE_HREF = /^[\u0000-\u0020]*(javascript|data|vbscript):/i;
const URL_ATTR = /^(href|src|xlink:href|action|formaction)$/;
const BLOCKED_ATTR = /^(style|srcdoc)$/;
// a browser drops tab, LF and CR anywhere in a url and trims leading C0 before reading the scheme
const URL_NOISE = /[\t\n\r]/g;

export function safeHref(href: string): string | undefined {
  const unsafe = UNSAFE_HREF.exec(href.replace(URL_NOISE, ''));
  if (unsafe) {
    // the scheme and never the href: warnOnce dedupes on its text and a catalog value is unbounded
    warnOnce(`blocked an unsafe href, it resolves to "${unsafe[1]!.toLowerCase()}:"`);
    return undefined;
  }
  return href;
}

// one link normalization for core + every adapter (applies safeHref)
export function normalizeLink(link: RichLink): { href?: string; target?: string; rel?: string } {
  const { href, target, rel } = typeof link === 'string' ? { href: link } : link;
  return { href: safeHref(href), target, rel };
}

// one attribute guard for bindDom + render, a catalog is untrusted input: undefined = skip
export function safeAttribute(name: string, value: string): string | undefined {
  const lower = name.toLowerCase();
  if (lower.startsWith('on') || BLOCKED_ATTR.test(lower)) return undefined;
  if (URL_ATTR.test(lower)) return safeHref(value);
  return value;
}

// children never reach a void element: a browser parses <br></br> as two <br>, hydration as one
export const VOID_TAGS = [
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
];

// phrasing-only, attribute-less → XSS-safe
export const RICH_TAGS = [
  'em',
  'strong',
  'code',
  'b',
  'i',
  'u',
  's',
  'small',
  'mark',
  'sub',
  'sup',
  'span',
  'kbd',
  'abbr',
  'br',
  'wbr',
];
