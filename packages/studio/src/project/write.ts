import {
  clearDrafts,
  extractProject,
  loadState,
  markDrafts,
  outdatedTranslations,
  readCatalog,
  recordTranslations,
  saveState,
  shippedCatalogs,
  validateMessage,
  validatePair,
  writeCatalog,
} from '@verbaly/compiler';
import type { AgentApprovals, Catalog, ResolvedConfig, State } from '@verbaly/compiler';
import { badRequest, HttpError } from '../util/errors';
import { own } from '../util/own';

export interface WriteMessageResult {
  locale: string;
  key: string;
  // what the catalog holds now: '' when only whitespace was typed, which is no translation
  text: string;
  clearedDraft: boolean;
  // what it replaced, so undo puts back that and nothing the panel guesses
  undo: Before;
}

// a translation and what the lock knew about it: the three move together or the lock lies
export interface Before {
  text: string;
  draft: boolean;
  stamp?: string;
  // the fingerprint of the words an agent approved, when one did
  approved?: string;
}

function held(cfg: ResolvedConfig, catalog: Catalog, locale: string, key: string): Before {
  const state = loadState(cfg);
  return {
    text: own(catalog, key) ?? '',
    draft: (state.drafts[locale] ?? []).includes(key),
    stamp: own(state.fingerprints[locale], key),
    approved: own(state.approvedByAgent?.[locale], key),
  };
}

// what an agent approved goes back with its mark: without it, undo would ask you to read it again
function putApprovals(state: State, locale: string, prints: Record<string, string>): void {
  if (!Object.keys(prints).length) return;
  const all = (state.approvedByAgent ??= Object.create(null) as AgentApprovals);
  const into = (all[locale] ??= Object.create(null) as Record<string, string>);
  for (const [key, print] of Object.entries(prints)) into[key] = print;
}

function approvalsOf(state: State, locale: string, keys: string[]): Record<string, string> {
  const out: Record<string, string> = Object.create(null);
  for (const key of keys) {
    const print = own(state.approvedByAgent?.[locale], key);
    if (print) out[key] = print;
  }
  return out;
}

// The other writer is an agent: a text it saved after you read yours is asked about, never lost.
function sameAsRead(catalog: Catalog, locale: string, key: string, was?: string): void {
  const now = own(catalog, key) ?? '';
  if (was === undefined || now === was) return;
  throw new HttpError(409, `${locale}.json changed while you were writing`, { now });
}

// A human wrote it, so it is reviewed and stamped for the text that ships, as import does.
export async function writeMessage(
  cfg: ResolvedConfig,
  locale: string,
  key: string,
  text: string,
  was?: string,
  // the source text it was written next to: the code may say another one by now
  from?: string,
): Promise<WriteMessageResult> {
  targetOf(cfg, locale);
  // the review state is written after the catalog: an unreadable one stops the save before it
  loadState(cfg);
  const catalogs = { [cfg.sourceLocale]: readCatalog(cfg, cfg.sourceLocale) };
  const registry = await extractProject(cfg);
  // checked against the text that ships, the one check reads every translation against
  const source = shippedCatalogs(cfg, catalogs, registry, { newKeys: false })[cfg.sourceLocale]!;
  // hasOwn, not `in`: `in` walks the prototype, so toString and __proto__ would pass this guard
  if (!Object.hasOwn(source, key)) {
    throw badRequest(`"${key}" is not in the source catalog, so Studio will not create it`);
  }
  // '' is untranslated everywhere else, so whitespace is that and not a translation to validate
  const value = text.trim() ? text : '';
  // the same two calls check() makes: validatePair alone misses a plural block with no other case
  const issues = value
    ? [...validateMessage(value, locale), ...validatePair(source[key] as string, value)]
    : [];
  const errors = issues.filter((issue) => issue.severity === 'error');
  if (errors.length) {
    throw badRequest(`${errors.map((issue) => issue.message).join('; ')}`);
  }

  const catalog = readCatalog(cfg, locale);
  sameAsRead(catalog, locale, key, was);
  const undo = held(cfg, catalog, locale, key);
  writeCatalog(cfg, locale, { ...catalog, [key]: value });
  const read = { ...source, [key]: from ?? source[key]! };
  recordTranslations(cfg, read, [{ locale, entries: [{ key, text: value }], draft: false }]);
  return { locale, key, text: value, clearedDraft: undo.draft, undo };
}

export interface PutResult {
  locale: string;
  key: string;
  text: string;
  draft: boolean;
  undo: Before;
}

// Not validated on purpose: it is a text this project already had, put back with its own state.
export function putBack(
  cfg: ResolvedConfig,
  locale: string,
  key: string,
  before: Before,
  was?: string,
): PutResult {
  targetOf(cfg, locale);
  const state = loadState(cfg);
  if (!Object.hasOwn(readCatalog(cfg, cfg.sourceLocale), key)) {
    throw badRequest(`"${key}" is not in the source catalog, so Studio will not create it`);
  }
  const catalog = readCatalog(cfg, locale);
  sameAsRead(catalog, locale, key, was);
  const undo = held(cfg, catalog, locale, key);
  writeCatalog(cfg, locale, { ...catalog, [key]: before.text });
  if (before.draft) markDrafts(state.drafts, locale, [key]);
  else clearDrafts(state.drafts, locale, [key]);
  const stamps = (state.fingerprints[locale] ??= Object.create(null) as Record<string, string>);
  if (before.stamp) stamps[key] = before.stamp;
  else delete stamps[key];
  delete state.approvedByAgent?.[locale]?.[key];
  if (before.draft && before.approved) putApprovals(state, locale, { [key]: before.approved });
  saveState(cfg, state);
  return { locale, key, text: before.text, draft: before.draft, undo };
}

// the keys whose text is still the one that was read: calling another text good is not yours to do
function stillRead(
  cfg: ResolvedConfig,
  locale: string,
  keys: string[],
  texts?: Record<string, string>,
): string[] {
  if (!texts) return keys;
  const catalog = readCatalog(cfg, locale);
  return keys.filter((key) => own(texts, key) === (own(catalog, key) ?? ''));
}

// what keeping replaced, handed to the panel so undo puts back that and nothing it guesses
export interface KeptBefore {
  stamps: Record<string, string>;
  drafts: string[];
  approved: Record<string, string>;
}

export interface KeepResult {
  locale: string;
  keys: string[];
  undo: KeptBefore;
}

function targetOf(cfg: ResolvedConfig, locale: string): void {
  if (locale === cfg.sourceLocale) {
    throw badRequest('the source text lives in your code, Studio never edits it');
  }
  if (!cfg.locales.includes(locale)) {
    throw badRequest(`${locale} is not one of this project's locales`);
  }
}

// A person read it against the new text and it still holds: what `review --approve` does, per key.
export async function keepOutdated(
  cfg: ResolvedConfig,
  locale: string,
  keys: string[],
  texts?: Record<string, string>,
  // the source texts they were read next to, by key
  sources?: Record<string, string>,
): Promise<KeepResult> {
  targetOf(cfg, locale);
  const catalogs = {
    [cfg.sourceLocale]: readCatalog(cfg, cfg.sourceLocale),
    [locale]: readCatalog(cfg, locale),
  };
  const registry = await extractProject(cfg);
  const shipped = shippedCatalogs(cfg, catalogs, registry, { newKeys: false });
  // asked again here: the panel may be older than the last extract or the last save
  const state = loadState(cfg);
  const asked = new Set(stillRead(cfg, locale, keys, texts));
  const source = shipped[cfg.sourceLocale]!;
  const moved = (key: string): boolean => (own(sources, key) ?? source[key]) !== source[key];
  const kept = outdatedTranslations(cfg, shipped, state.fingerprints)
    .filter((entry) => entry.locale === locale && asked.has(entry.key) && !moved(entry.key))
    .map((entry) => entry.key);
  const stamps: Record<string, string> = Object.create(null);
  for (const key of kept) stamps[key] = state.fingerprints[locale]![key]!;
  const drafts = (state.drafts[locale] ?? []).filter((key) => Object.hasOwn(stamps, key));
  const approved = approvalsOf(state, locale, drafts);
  const entries = kept.map((key) => ({ key, text: shipped[locale]![key]! }));
  recordTranslations(cfg, source, [{ locale, entries, draft: false }]);
  return { locale, keys: kept, undo: { stamps, drafts, approved } };
}

export function unkeep(cfg: ResolvedConfig, locale: string, before: KeptBefore): KeepResult {
  targetOf(cfg, locale);
  const state = loadState(cfg);
  const stamps = (state.fingerprints[locale] ??= Object.create(null) as Record<string, string>);
  const keys = Object.keys(before.stamps);
  for (const key of keys) stamps[key] = before.stamps[key]!;
  markDrafts(state.drafts, locale, before.drafts);
  putApprovals(state, locale, before.approved);
  saveState(cfg, state);
  return { locale, keys, undo: before };
}

export interface ApproveResult {
  locale: string;
  approved: number;
  keys: string[];
  // the ones an agent had approved, with the words it approved: undo hands them back
  byAgent: Record<string, string>;
}

// The lock is read here and saved whole: a stale copy would drop another language's drafts.
export function approve(
  cfg: ResolvedConfig,
  locale: string,
  keys?: string[],
  texts?: Record<string, string>,
): ApproveResult {
  if (!cfg.locales.includes(locale)) {
    throw badRequest(`${locale} is not one of this project's locales`);
  }
  const state = loadState(cfg);
  const had = state.drafts[locale] ?? [];
  // the keys it really cleared, because undo has to put back exactly those and nothing else
  const asked = keys ? had.filter((key) => keys.includes(key)) : [...had];
  const cleared = stillRead(cfg, locale, asked, texts);
  const byAgent = approvalsOf(state, locale, cleared);
  clearDrafts(state.drafts, locale, cleared);
  saveState(cfg, state);
  return { locale, approved: cleared.length, keys: cleared, byAgent };
}

// Undo is not a nicety here: the flag records who wrote the text, so restoring it restores a fact.
export function unapprove(
  cfg: ResolvedConfig,
  locale: string,
  keys: string[],
  byAgent: Record<string, string> = {},
): ApproveResult {
  if (!cfg.locales.includes(locale)) {
    throw badRequest(`${locale} is not one of this project's locales`);
  }
  const state = loadState(cfg);
  markDrafts(state.drafts, locale, keys);
  putApprovals(state, locale, byAgent);
  saveState(cfg, state);
  return { locale, approved: keys.length, keys, byAgent };
}
