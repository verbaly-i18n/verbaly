import { flatten } from 'verbaly';
import { emptyCatalog, own, type Catalog, type Catalogs } from '../catalog/catalog';
import { readState, sourceOf } from '../catalog/lock';
import type { HeldText, MovedText } from '../catalog/state';
import type { ResolvedConfig } from '../config/config';
import { MessageRegistry } from './registry';
import { stableKey } from '../util/key';

// the key an empty t`` had while it was extracted: no text will ever own it again
const EMPTY_TEXT = stableKey('');

// a source text the code wrote over, and what the catalog said before
export interface ReplacedText {
  key: string;
  before: string;
}

export interface SyncResult {
  // keys new to each catalog; a source text the code rewrote is in replaced, not here
  added: Record<string, string[]>;
  replaced: ReplacedText[];
}

// fills source texts + '' placeholders; a text written in the code always wins over the catalog
export function syncCatalogs(
  cfg: ResolvedConfig,
  catalogs: Catalogs,
  registry: MessageRegistry,
): SyncResult {
  const added = emptyCatalog<string[]>();
  const replaced: ReplacedText[] = [];
  const source = own(catalogs, cfg.sourceLocale) ?? (catalogs[cfg.sourceLocale] = emptyCatalog());

  for (const [key, msg] of registry.messages()) {
    const before = own(source, key);
    if (before === msg.message) continue;
    source[key] = msg.message;
    if (before) replaced.push({ key, before });
    else (added[cfg.sourceLocale] ??= []).push(key);
  }

  const needed = Object.keys(source);
  for (const locale of cfg.locales) {
    if (locale === cfg.sourceLocale) continue;
    const catalog = own(catalogs, locale) ?? (catalogs[locale] = emptyCatalog());
    for (const key of needed) {
      if (own(catalog, key) === undefined) {
        catalog[key] = '';
        (added[locale] ??= []).push(key);
      }
    }
  }
  return { added, replaced };
}

// what each project had in use at its last sync, so a dev server sees a key stop being used
const usedLast = new Map<string, Set<string>>();

export interface TextMoves {
  moved: Record<string, MovedText[]>;
  // what stays where it is, and prune must not take: it may be the only translation there is
  held: Record<string, HeldText[]>;
  // something broken is in the way: these go once it is fixed, so they are not written as empty
  later: Record<string, string[]>;
}

// keys left empty whose exact text has a translation under a key nothing uses any more
export function movedTexts(
  cfg: ResolvedConfig,
  catalogs: Catalogs,
  registry: MessageRegistry,
  options: { dryRun?: boolean; prune?: boolean } = {},
): TextMoves {
  const moved = emptyCatalog<MovedText[]>();
  const held = emptyCatalog<HeldText[]>();
  const later = emptyCatalog<string[]>();
  // a file the parser could not read may still use the old key
  const unread = registry.parseErrors().length > 0;
  const source = own(shippedCatalogs(cfg, catalogs, registry), cfg.sourceLocale)!;
  const inUse = usedIn(registry);
  const wasUsed = usedLast.get(cfg.root);
  if (!options.dryRun && !unread) {
    usedLast.set(cfg.root, new Set([...registry.messages().keys(), ...registry.usedKeys().keys()]));
  }
  let lock: ReturnType<typeof readState> | undefined;
  for (const locale of cfg.locales) {
    if (locale === cfg.sourceLocale) continue;
    const catalog = own(catalogs, locale) ?? {};
    // a key this prune takes away needs no words
    const wants = (key: string): boolean => !options.prune || inUse(key);
    const empty = Object.keys(source).filter(
      (key) => source[key] && !own(catalog, key) && wants(key),
    );
    const free = Object.keys(catalog).filter((key) => catalog[key] && !inUse(key));
    if (empty.length === 0 || free.length === 0) continue;
    lock ??= readState(cfg);
    const stamps = own(lock.state.fingerprints, locale) ?? {};
    const byText = new Map<string, string[]>();
    for (const key of free) {
      const was = own(stamps, key);
      const text = own(source, key);
      // out of the source, its stamp says which text it was for, and a generated key is its own
      const print = text ? stableKey(text) : was ? sourceOf(was) : key;
      byText.set(print, [...(byText.get(print) ?? []), key]);
    }
    for (const key of empty) {
      // with no code that names the new key, only one that left the source is surely the old
      const from = (byText.get(stableKey(source[key]!)) ?? []).filter(
        (old) => inUse(key) || !own(source, old),
      );
      if (from.length === 0) continue;
      // empty since before is a person's to fill, unless the old key was in use until now
      const fresh = own(catalog, key) === undefined || from.some((old) => wasUsed?.has(old));
      // two that say it differently are for a person to choose, and so is one that may be a draft
      const agreed = new Set(from.map((old) => catalog[old])).size === 1;
      const blocked = unread || lock.problem !== undefined;
      if (fresh && agreed && !blocked) (moved[locale] ??= []).push({ key, from: from[0]! });
      else (held[locale] ??= []).push({ key, from, ...(blocked && agreed && { blocked }) });
      if (blocked && own(catalog, key) === undefined) (later[locale] ??= []).push(key);
    }
  }
  return { moved, held, later };
}

// what the code reads or may read: any other key is one nobody uses
function usedIn(registry: MessageRegistry): (key: string) => boolean {
  const keep = new Set([...registry.messages().keys(), ...registry.usedKeys().keys()]);
  const reachable = registry.inOpenScope();
  return (key) => keep.has(key) || Boolean(reachable(key));
}

// the catalogs as a build ships them: the code's text wherever the code owns one, read-only
export function shippedCatalogs(
  cfg: ResolvedConfig,
  catalogs: Catalogs,
  registry: MessageRegistry,
  // false: only keys the source catalog has, for the commands that run after extract
  options: { newKeys?: boolean } = {},
): Catalogs {
  // flatten returns a fresh catalog with no prototype: the code writes into it, never the caller's
  const source = flatten(catalogs[cfg.sourceLocale] ?? {});
  for (const [key, msg] of registry.messages()) {
    if (options.newKeys !== false || own(source, key) !== undefined) source[key] = msg.message;
  }
  return Object.assign(emptyCatalog<Catalog>(), catalogs, { [cfg.sourceLocale]: source });
}

// left in the catalogs, check asks every language for it; one that translated it keeps it
export function dropEmptyText(
  cfg: ResolvedConfig,
  catalogs: Catalogs,
  pruned: Record<string, string[]>,
): void {
  const held = cfg.locales.filter((locale) => {
    const catalog = own(catalogs, locale);
    return catalog && own(catalog, EMPTY_TEXT) !== undefined;
  });
  if (held.some((locale) => catalogs[locale]![EMPTY_TEXT])) return;
  for (const locale of held) {
    delete catalogs[locale]![EMPTY_TEXT];
    (pruned[locale] ??= []).push(EMPTY_TEXT);
  }
}

// drops keys no longer referenced
export function pruneCatalogs(
  cfg: ResolvedConfig,
  catalogs: Catalogs,
  registry: MessageRegistry,
  held: Record<string, HeldText[]> = {},
): Record<string, string[]> {
  const removed = emptyCatalog<string[]>();
  // in every language: the source is what says which text the others translate
  const waiting = new Set(
    Object.values(held).flatMap((texts) => texts.flatMap(({ from }) => from)),
  );
  // a file the parser could not read still uses its keys, so pruning now deletes live translations
  if (registry.parseErrors().length > 0) return removed;
  const inUse = usedIn(registry);
  for (const locale of cfg.locales) {
    const catalog = own(catalogs, locale);
    if (!catalog) continue;
    for (const key of Object.keys(catalog)) {
      if (!inUse(key) && !waiting.has(key)) {
        delete catalog[key];
        (removed[locale] ??= []).push(key);
      }
    }
  }
  return removed;
}
