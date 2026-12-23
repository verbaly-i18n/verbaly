import { existsSync } from 'node:fs';
import { readDependencies } from '../config/host';
import type { Catalog } from './catalog';
import { catalogPath, emptyCatalog, readCatalog, writeCatalog } from './catalog';
import type { ResolvedConfig } from '../config/config';
import { loadState, saveState } from './lock';

export interface MigrateBrace {
  locale: string;
  key: string;
  before: string;
  after: string;
}

export interface MigratePlural {
  locale: string;
  key: string;
  from: string[];
  after: string;
}

export interface MigrateSkip {
  locale: string;
  key: string;
  reason: string;
}

export interface MigrateResult {
  detected: string[];
  braces: MigrateBrace[];
  plurals: MigratePlural[];
  skipped: MigrateSkip[];
  written: string[];
  // converted by an earlier --write: their braces are Verbaly's now and stay as they are
  remembered: string[];
}

export interface MigrateOptions {
  write?: boolean;
  plurals?: boolean;
}

// The libraries whose catalogs this understands; the name is what the report shows.
const VUE = ['vue-i18n', '@nuxtjs/i18n'];
const KNOWN = ['i18next', 'react-i18next', ...VUE, 'react-intl', 'next-intl', 'svelte-i18n'];

export function detectLibraries(root: string): string[] {
  const deps = readDependencies(root);
  return KNOWN.filter((name) => deps[name] !== undefined);
}

// i18next writes a format and an unescape inside the braces, and neither maps one to one.
const PLAIN = /\{\{\s*([A-Za-z_$][\w$]*)\s*\}\}/g;
const FORMATTED = /\{\{\s*-?\s*[A-Za-z_$][\w$]*\s*,[^}]*\}\}/;
const UNESCAPED = /\{\{\s*-\s*[A-Za-z_$][\w$]*\s*\}\}/;
const NESTED = /\$t\(/;
// any {{…}} is i18next's syntax: a catalog with none says nothing about whose braces it holds
const DOUBLE = /\{\{[^{}]*\}\}/;
const DOUBLES = new RegExp(DOUBLE.source, 'g');
const ONE_PLAIN = new RegExp(`^${PLAIN.source}$`);
const NAME = /^\s*([A-Za-z_$][\w$]*)\s*$/;

// Everything i18next has ever suffixed a plural with, newest spelling first.
const CATEGORIES = ['zero', 'one', 'two', 'few', 'many', 'other'];
const SUFFIX = new RegExp(`^(.*)_(${[...CATEGORIES, 'plural'].join('|')})$`);

// what a value uses that has no one-to-one Verbaly form, so a person decides it
function i18nextProblem(text: string): string | undefined {
  if (NESTED.test(text)) return 'uses $t() nesting, which has no direct equivalent';
  if (UNESCAPED.test(text)) return 'uses {{- name}}, so decide whether the message is rich';
  if (FORMATTED.test(text)) return 'uses an i18next format, which needs the matching Verbaly one';
  for (const [double] of text.matchAll(DOUBLES)) {
    if (!ONE_PLAIN.test(double))
      return 'uses {{…}} with more than a name, which needs a Verbaly param';
  }
  return undefined;
}

const VUE_LITERAL = /\{\s*(?:'[^']*'|"[^"]*"|`[^`]*`)\s*\}/;
const VUE_LINK = /@(?:\.\w+)?:[\w({]/;
const VUE_LIST = /\{\s*\d+\s*\}/;

// vue-i18n writes these outside any block, so Verbaly would show them as they are
function vueProblem(text: string): string | undefined {
  if (VUE_LITERAL.test(text)) return "uses {'…'}, so write the character itself";
  if (text.includes('|')) return 'separates plural forms with |: {count | one: … | other: …}';
  if (VUE_LINK.test(text)) return 'links another message with @:, so write its text here';
  if (VUE_LIST.test(text)) return 'names a value by its place, like {0}, so give it a name';
  return undefined;
}

// the styles the runtime reads; any other renders the plain value
const ICU_STYLE = /\{\s*\w+\s*,\s*(number|date|time)\s*,([^{}]*)\}/g;
const STYLES: Record<string, RegExp> = {
  number: /^(?:integer|percent)$/,
  date: /^(?:full|long|medium|short)$/,
  time: /^(?:full|long|medium|short)$/,
};

function icuProblem(text: string): string | undefined {
  for (const [block, type, style] of text.matchAll(ICU_STYLE)) {
    if (!STYLES[type!]!.test(style!.trim()))
      return `uses the style of ${block}, which Verbaly does not have`;
  }
  return undefined;
}

// i18next reads {{name}} as a param and a lone brace as text; Verbaly reads both the other way
function convertBraces(text: string): string {
  let out = '';
  let last = 0;
  for (const match of text.matchAll(PLAIN)) {
    out += escapeBraces(text.slice(last, match.index)) + `{${match[1]}}`;
    last = match.index + match[0].length;
  }
  return out + escapeBraces(text.slice(last));
}

function escapeBraces(text: string): string {
  return text.replace(/[{}]/g, (brace) => brace + brace);
}

// a form becomes a case of a block, where # prints the count and some characters would end it
const inPlural = (text: string): string => text.replace(/[{}#|]/g, (ch) => ch + ch);
// an ordinal is ICU, the one syntax with its rules: a quoted run is text there
const inOrdinal = (text: string): string =>
  text.replace(/'/g, "''").replace(/[{}#]+/g, (run) => `'${run}'`);

function toVariant(text: string, literal: (text: string) => string): string | undefined {
  let out = '';
  let plain = '';
  let i = 0;
  const flush = (): void => {
    out += literal(plain);
    plain = '';
  };
  while (i < text.length) {
    const ch = text[i]!;
    if ((ch === '{' || ch === '}') && text[i + 1] === ch) {
      plain += ch;
      i += 2;
    } else if (ch === '{') {
      const close = text.indexOf('}', i);
      const name = close < 0 ? undefined : NAME.exec(text.slice(i + 1, close))?.[1];
      // a block inside a form would nest blind: that one is merged by hand
      if (name === undefined) return undefined;
      flush();
      out += name === 'count' ? '#' : `{${name}}`;
      i = close + 1;
    } else {
      plain += ch;
      i += 1;
    }
  }
  flush();
  return out;
}

// i18next takes _zero for a count of 0 in every language, and a plural rule has it only in some
function zeroOf(locale: string): string {
  try {
    const { pluralCategories } = new Intl.PluralRules(locale).resolvedOptions();
    return pluralCategories.includes('zero') ? 'zero' : '=0';
  } catch {
    return '=0';
  }
}

function order(a: string, b: string): number {
  return CATEGORIES.indexOf(a) - CATEGORIES.indexOf(b);
}

function mergePlurals(
  locale: string,
  catalog: Catalog,
  out: Catalog,
  plurals: MigratePlural[],
  skipped: MigrateSkip[],
  fromI18next: boolean,
): void {
  // the original key rides along: _plural and _other both mean "other", and only one of them exists
  const groups = new Map<string, Map<string, { key: string; value: string }>>();
  const legacy = new Set<string>();
  for (const [key, value] of Object.entries(catalog)) {
    const match = SUFFIX.exec(key);
    if (!match || typeof value !== 'string') continue;
    const [, base, suffix] = match;
    if (suffix === 'plural') legacy.add(base!);
    const category = suffix === 'plural' ? 'other' : suffix!;
    if (!groups.has(base!)) groups.set(base!, new Map());
    groups.get(base!)!.set(category, { key, value });
  }

  for (const [base, forms] of groups) {
    // key_ordinal_one is what i18next reads for { ordinal: true }: 1st, 2nd, 3rd
    const ordinal = base.endsWith('_ordinal');
    const bare = catalog[base];
    // i18next before v21 spelled the pair `key` + `key_plural`, so the bare key is the singular
    if (legacy.has(base) && typeof bare === 'string' && !forms.has('one')) {
      forms.set('one', { key: base, value: bare });
    } else if (bare !== undefined) {
      skipped.push({
        locale,
        key: base,
        reason: `"${base}" already exists, so merging would overwrite it`,
      });
      continue;
    }
    if (!forms.has('other')) {
      skipped.push({
        locale,
        key: base,
        reason: 'no _other form, so the block would have no catch-all',
      });
      continue;
    }
    // one form is not a plural: merging it would render the plural wording for a count of one
    if (forms.size === 1 && !ordinal) {
      skipped.push({
        locale,
        key: base,
        reason: 'only a plural form, so add the singular before merging',
      });
      continue;
    }
    const sorted = [...forms.entries()].sort((a, b) => order(a[0], b[0]));
    const cases: string[] = [];
    let problem: string | undefined;
    for (const [category, form] of sorted) {
      problem = fromI18next ? i18nextProblem(form.value) : undefined;
      const body = problem
        ? undefined
        : toVariant(
            fromI18next ? convertBraces(form.value) : form.value,
            ordinal ? inOrdinal : inPlural,
          );
      if (body === undefined) {
        problem ??= 'a form holds more than a name in braces, so merge it by hand';
        break;
      }
      if (ordinal) cases.push(`${category} {${body}}`);
      else cases.push(`${category === 'zero' ? zeroOf(locale) : category}: ${body}`);
    }
    if (problem) {
      skipped.push({ locale, key: base, reason: problem });
      continue;
    }
    const merged = ordinal
      ? `{count, selectordinal, ${cases.join(' ')}}`
      : `{count | ${cases.join(' | ')}}`;
    for (const [, form] of sorted) delete out[form.key];
    out[base] = merged;
    plurals.push({ locale, key: base, from: sorted.map(([, form]) => form.key), after: merged });
  }
}

// Catalogs only: the code side is `verbaly wrap` and a hook swap, and neither is mechanical here.
export function migrateCatalogs(cfg: ResolvedConfig, options: MigrateOptions = {}): MigrateResult {
  const braces: MigrateBrace[] = [];
  const plurals: MigratePlural[] = [];
  const skipped: MigrateSkip[] = [];
  const written: string[] = [];
  const state = loadState(cfg);
  const done = new Set(state.migrated ?? []);
  const catalogs = new Map(cfg.locales.map((locale) => [locale, readCatalog(cfg, locale)]));
  const pending = cfg.locales.filter((locale) => !done.has(locale));
  const detected = detectLibraries(cfg.root);
  const fromVue = detected.some((name) => VUE.includes(name));
  // a lone brace is text to i18next and a param to Verbaly: only i18next's {{…}} says whose it is
  const fromI18next = pending.some((locale) =>
    Object.values(catalogs.get(locale)!).some(
      (value) => typeof value === 'string' && (DOUBLE.test(value) || NESTED.test(value)),
    ),
  );

  for (const locale of cfg.locales) {
    const catalog = catalogs.get(locale)!;
    const out: Catalog = Object.assign(emptyCatalog(), catalog);
    const convert = fromI18next && !done.has(locale);
    // a converted language is never converted again, and what a person still owes is said each run
    const reported = convert || done.has(locale);

    for (const [key, value] of Object.entries(catalog)) {
      const foreign = (fromVue ? vueProblem(value) : undefined) ?? icuProblem(value);
      if (foreign) skipped.push({ locale, key, reason: foreign });
      if (!reported || foreign) continue;
      const problem = i18nextProblem(value);
      if (problem) {
        skipped.push({ locale, key, reason: problem });
        continue;
      }
      if (!convert) continue;
      const after = convertBraces(value);
      if (after !== value) {
        braces.push({ locale, key, before: value, after });
        out[key] = after;
      }
    }

    if (options.plurals) {
      mergePlurals(locale, catalog, out, plurals, skipped, convert);
      // a form that went into a block is gone as a key: its own line would count a message twice
      const merged = new Set(
        plurals.filter((entry) => entry.locale === locale).flatMap((entry) => entry.from),
      );
      const left = braces.filter((entry) => entry.locale !== locale || !merged.has(entry.key));
      braces.splice(0, braces.length, ...left);
    }

    const changed =
      braces.some((b) => b.locale === locale) || plurals.some((p) => p.locale === locale);
    if (changed && options.write) {
      writeCatalog(cfg, locale, out);
      written.push(locale);
    }
  }

  // remembered once written: a later run would read every escape it wrote as an i18next param
  if (options.write && fromI18next) {
    const converted = pending.filter((locale) => existsSync(catalogPath(cfg, locale)));
    if (converted.length) saveState(cfg, { ...state, migrated: [...done, ...converted] });
  }

  const remembered = cfg.locales.filter((locale) => done.has(locale));
  return { detected, braces, plurals, skipped, written, remembered };
}
