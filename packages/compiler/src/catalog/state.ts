import { existsSync } from 'node:fs';
import { flatten, type MessageTree } from 'verbaly';
import { catalogPath, emptyCatalog, own, type Catalog, type Catalogs } from './catalog';
import { targetLocales, type ResolvedConfig } from '../config/config';
import {
  clearDrafts,
  fingerprint,
  loadState,
  markDrafts,
  saveState,
  sourceOf,
  stamp,
  translationOf,
  type AgentApprovals,
  type Drafts,
  type Fingerprints,
  type State,
} from './lock';
import { stableKey } from '../util/key';
import { byCodeUnit } from '../util/text';

export interface OutdatedEntry {
  locale: string;
  key: string;
}

// a translation just written, and the source text it was written for when that is not today's
export interface WrittenTranslation {
  key: string;
  text: string;
  source?: string;
}

// a translation copied to the key its text has now, from one nothing uses any more
export interface MovedText {
  key: string;
  from: string;
}

// words an empty key could take, with no sure way to say which or no lock to say what they are
export interface HeldText {
  key: string;
  from: string[];
  // the lock is in the way, and once it is fixed the words go by themselves
  blocked?: true;
}

export interface TranslationWrite {
  locale: string;
  entries: WrittenTranslation[];
  draft?: boolean;
}

// the state follows the catalogs it is shown; a locale whose catalog was not read stays as it was
export function updateState(cfg: ResolvedConfig, catalogs: Catalogs): State {
  const read = loadState(cfg);
  const refreshed = refreshState(cfg, catalogs, read);
  // read again: what another process saved while this one refreshed is kept, never written over
  const next = keepTheirs(refreshed, read, loadState(cfg));
  saveState(cfg, next);
  return next;
}

// three versions of the lock: this run's, the one it read, and the one on disk now
function keepTheirs(mine: State, base: State, theirs: State): State {
  const drafts: Drafts = emptyCatalog();
  for (const locale of localesOf(mine.drafts, base.drafts, theirs.drafts)) {
    const keys = merged(
      own(mine.drafts, locale),
      own(base.drafts, locale),
      own(theirs.drafts, locale),
    );
    if (keys.length) drafts[locale] = keys;
  }
  const [m, b, t] = [mine, base, theirs];
  const fingerprints = mergedPrints(m.fingerprints, b.fingerprints, t.fingerprints);
  const approved = mergedPrints(m.approvedByAgent, b.approvedByAgent, t.approvedByAgent);
  const migrated = merged(mine.migrated, base.migrated, theirs.migrated);
  return {
    drafts,
    fingerprints,
    ...(Object.keys(approved).length > 0 && { approvedByAgent: approved }),
    ...(migrated.length > 0 && { migrated }),
  };
}

type Prints = Record<string, Record<string, string>>;

function mergedPrints(mine: Prints = {}, base: Prints = {}, theirs: Prints = {}): Prints {
  const out: Prints = emptyCatalog();
  for (const locale of localesOf(mine, base, theirs)) {
    const [m = {}, b = {}, t = {}] = [mine, base, theirs].map((each) => own(each, locale));
    const prints: Record<string, string> = emptyCatalog();
    for (const key of new Set([...Object.keys(m), ...Object.keys(b), ...Object.keys(t)])) {
      // a print this run changed is its own; any other is whatever the disk holds now
      const value = own(m, key) !== own(b, key) ? own(m, key) : own(t, key);
      if (value !== undefined) prints[key] = value;
    }
    if (Object.keys(prints).length) out[locale] = prints;
  }
  return out;
}

function localesOf(...maps: Readonly<Record<string, unknown>>[]): Set<string> {
  return new Set(maps.flatMap((map) => Object.keys(map)));
}

// what this run holds, plus what the other one added since the read, minus what it took away
function merged(mine: string[] = [], base: string[] = [], theirs: string[] = []): string[] {
  const before = new Set(base);
  const now = new Set(theirs);
  const out = new Set(mine.filter((entry) => !before.has(entry) || now.has(entry)));
  for (const entry of theirs) if (!before.has(entry)) out.add(entry);
  return [...out];
}

function refreshState(cfg: ResolvedConfig, catalogs: Catalogs, previous: State): State {
  const flat = flatCatalogs(catalogs);
  const source = flat[cfg.sourceLocale] ?? {};
  // a narrowed --locales run, or a catalog missing mid-checkout, must never erase what it held
  const shown = new Set(
    targetLocales(cfg).filter(
      (locale) => Object.hasOwn(flat, locale) && existsSync(catalogPath(cfg, locale)),
    ),
  );
  const drafts: Drafts = emptyCatalog();
  for (const [locale, keys] of Object.entries(previous.drafts)) {
    if (!shown.has(locale)) {
      drafts[locale] = keys;
      continue;
    }
    // a draft counts only while its translation is present: a pruned key is missing, not a draft
    const live = keys.filter((key) => own(flat[locale]!, key));
    if (live.length) drafts[locale] = live;
  }
  const fingerprints: Fingerprints = emptyCatalog();
  for (const [locale, stamps] of Object.entries(previous.fingerprints)) {
    if (!shown.has(locale)) fingerprints[locale] = stamps;
  }
  for (const locale of shown) {
    const stamps = refreshStamps(source, flat[locale]!, previous.fingerprints[locale] ?? {});
    if (Object.keys(stamps).length) fingerprints[locale] = stamps;
  }
  const approved: AgentApprovals = emptyCatalog();
  for (const [locale, prints] of Object.entries(previous.approvedByAgent ?? {})) {
    if (!shown.has(locale)) approved[locale] = prints;
    else {
      // rewritten since the agent read it, so what it approved is gone and the text waits again
      const still = Object.entries(prints).filter(([key, print]) =>
        sameText(flat[locale]!, key, print),
      );
      if (still.length) approved[locale] = Object.assign(emptyCatalog(), Object.fromEntries(still));
    }
  }
  return {
    drafts,
    fingerprints,
    ...(Object.keys(approved).length > 0 && { approvedByAgent: approved }),
    migrated: previous.migrated,
  };
}

// whether the catalog still holds the translation a fingerprint was taken of
function sameText(catalog: Catalog, key: string, print: string | undefined): boolean {
  const translated = own(catalog, key);
  return print !== undefined && !!translated && fingerprint(translated) === print;
}

// a stamp lives as long as its translation: kept while the translation is unchanged
function refreshStamps(
  source: Catalog,
  catalog: Catalog,
  before: Record<string, string>,
): Record<string, string> {
  const after: Record<string, string> = emptyCatalog();
  for (const key of new Set([...Object.keys(before), ...Object.keys(source)])) {
    const translated = own(catalog, key);
    if (!translated) continue;
    const was = own(before, key);
    if (was !== undefined && translationOf(was) === fingerprint(translated)) {
      after[key] = was;
      continue;
    }
    const text = own(source, key);
    // a new or edited translation was written for the source as it reads now
    if (text && tracked(key, text)) after[key] = stamp(text, translated);
    // edited while its source is empty: the old stamp waits until there is a source again
    else if (was !== undefined) after[key] = was;
  }
  return after;
}

// a translation written now was written for a known source: stamped and flagged in one save
export function recordTranslations(
  cfg: ResolvedConfig,
  source: Catalog,
  writes: TranslationWrite[],
): State {
  const state = loadState(cfg);
  for (const { locale, entries, draft } of writes) {
    if (entries.length === 0) continue;
    const stamps = (state.fingerprints[locale] ??= emptyCatalog());
    for (const entry of entries) {
      const from = entry.source || own(source, entry.key);
      if (from && entry.text && tracked(entry.key, from)) {
        stamps[entry.key] = stamp(from, entry.text);
      }
    }
    const keys = entries.map((entry) => entry.key);
    if (draft === true) markDrafts(state.drafts, locale, keys);
    else if (draft === false) clearDrafts(state.drafts, locale, keys);
    // saved again is written again, the same words included: what an agent approved is gone
    const approved = draft === undefined ? undefined : own(state.approvedByAgent ?? {}, locale);
    if (approved) for (const key of keys) delete approved[key];
  }
  saveState(cfg, state);
  return state;
}

// a text that changed key keeps what is known about it: a draft, who approved it, its older source
export function recordMoves(cfg: ResolvedConfig, moved: Record<string, MovedText[]>): void {
  const state = loadState(cfg);
  for (const [locale, moves] of Object.entries(moved)) {
    const drafts = new Set(own(state.drafts, locale));
    const keys = moves.filter(({ from }) => drafts.has(from)).map(({ key }) => key);
    if (keys.length) markDrafts(state.drafts, locale, keys);
    for (const prints of [state.fingerprints, state.approvedByAgent]) {
      const known = prints && own(prints, locale);
      if (!known) continue;
      for (const { key, from } of moves) {
        const print = own(known, from);
        if (print === undefined) delete known[key];
        else known[key] = print;
      }
    }
  }
  saveState(cfg, state);
}

// a draft counts only while its translation is present: a pruned key is missing, not a draft
export function effectiveDrafts(drafts: Drafts, catalogs: Catalogs): Drafts {
  const out: Drafts = emptyCatalog();
  for (const [locale, keys] of Object.entries(drafts)) {
    const catalog = catalogs[locale] ?? {};
    const live = keys.filter((key) => own(catalog, key));
    if (live.length) out[locale] = live;
  }
  return out;
}

// the machine text no person has read, apart where the project lets an agent approve it
export interface UnreadDrafts {
  // what still waits for a person
  waiting: Drafts;
  // an agent read it again and approved it, and no person has
  byAgent: Drafts;
}

export function unreadDrafts(
  cfg: ResolvedConfig,
  catalogs: Catalogs,
  state: Pick<State, 'drafts' | 'approvedByAgent'>,
): UnreadDrafts {
  const live = effectiveDrafts(state.drafts, catalogs);
  // without review: 'agent' an approval counts for nothing, so taking the line out asks again
  if (cfg.review !== 'agent') return { waiting: live, byAgent: emptyCatalog() };
  const out: UnreadDrafts = { waiting: emptyCatalog(), byAgent: emptyCatalog() };
  for (const [locale, keys] of Object.entries(live)) {
    const prints = own(state.approvedByAgent ?? {}, locale) ?? {};
    const approved = keys.filter((key) => sameText(catalogs[locale]!, key, own(prints, key)));
    const settled = new Set(approved);
    const waiting = keys.filter((key) => !settled.has(key));
    if (approved.length) out.byAgent[locale] = approved;
    if (waiting.length) out.waiting[locale] = waiting;
  }
  return out;
}

// a hash key is its own text: a new text is a new key, so its translation can never be stale
function tracked(key: string, text: string): boolean {
  return stableKey(text) !== key;
}

export function outdatedTranslations(
  cfg: ResolvedConfig,
  catalogs: Catalogs,
  fingerprints: Fingerprints,
): OutdatedEntry[] {
  const source = catalogs[cfg.sourceLocale] ?? {};
  const out: OutdatedEntry[] = [];
  for (const locale of targetLocales(cfg)) {
    const catalog = catalogs[locale] ?? {};
    for (const [key, was] of Object.entries(fingerprints[locale] ?? {})) {
      const text = own(source, key);
      const translated = own(catalog, key);
      if (!text || !translated) continue;
      // edited since it was stamped: whoever touched it last wrote it against this source
      if (translationOf(was) !== fingerprint(translated)) continue;
      if (sourceOf(was) !== fingerprint(text)) out.push({ locale, key });
    }
  }
  // code unit order, the one the catalogs use: localeCompare differs from machine to machine
  return out.sort((a, b) => byCodeUnit(a.locale, b.locale) || byCodeUnit(a.key, b.key));
}

// a person read it against the new source and kept it: stamp it as written for that source
export function acceptOutdated(
  cfg: ResolvedConfig,
  catalogs: Catalogs,
  fingerprints: Fingerprints,
  entries: OutdatedEntry[],
): void {
  const source = catalogs[cfg.sourceLocale] ?? {};
  for (const { locale, key } of entries) {
    const text = own(source, key);
    const translated = own(catalogs[locale] ?? {}, key);
    if (!text || !translated) continue;
    (fingerprints[locale] ??= emptyCatalog())[key] = stamp(text, translated);
  }
}

// a caller may hand nested groups, and every key here is the dotted one t() reads
function flatCatalogs(catalogs: Catalogs): Catalogs {
  const out = emptyCatalog<Catalog>();
  for (const [locale, catalog] of Object.entries(catalogs)) {
    out[locale] = flatten(catalog as unknown as MessageTree);
  }
  return out;
}
