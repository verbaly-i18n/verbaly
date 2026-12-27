import { existsSync, readFileSync } from 'node:fs';
import {
  catalogPath,
  emptyCatalog,
  loadCatalogs,
  own,
  readCatalog,
  writeCatalog,
  type Catalog,
  type Catalogs,
} from '../catalog/catalog';
import { writeDts } from '../emit/codegen';
import type { ResolvedConfig } from '../config/config';
import { extractProject } from '../scan/extract';
import {
  dropEmptyText,
  movedTexts,
  pruneCatalogs,
  syncCatalogs,
  type ReplacedText,
} from '../scan/sync';
import { scanFindings, type Finding } from '../gate/findings';
import type { MessageRegistry } from '../scan/registry';
import { analyzeFile } from '../scan/sfc';
import { recordMoves, updateState, type HeldText, type MovedText } from '../catalog/state';
import { lockNews, stateFile, type State } from '../catalog/lock';

export interface SyncProjectOptions {
  prune?: boolean;
  dryRun?: boolean;
  registry?: MessageRegistry;
  catalogs?: Catalogs;
  confirm?: boolean;
  write?: 'all' | 'changed';
}

export interface SyncProjectResult {
  registry: MessageRegistry;
  catalogs: Catalogs;
  messages: number;
  inCode: number;
  added: Record<string, string[]>;
  replaced: ReplacedText[];
  // translations that went to the key their text has now
  moved: Record<string, MovedText[]>;
  // what a prune left in, since an empty key may still take its words
  kept: Record<string, HeldText[]>;
  pruned: Record<string, string[]>;
  pruneBlocked: boolean;
  findings: Finding[];
  written: Record<string, string>;
  state?: State;
  stateProblem?: string;
}

// the one way the code reaches the catalogs: scan, prune, sync, write, keep the state in step
export async function syncProject(
  cfg: ResolvedConfig,
  options: SyncProjectOptions = {},
): Promise<SyncProjectResult> {
  const registry = options.registry ?? (await extractProject(cfg));
  const catalogs = options.catalogs ?? loadCatalogs(cfg);
  if (options.confirm) confirmFromDisk(cfg, catalogs, registry);
  const before = stateFile(cfg);
  // read before prune takes the old keys away
  const texts = movedTexts(cfg, catalogs, registry, options);
  const { held, later } = texts;
  let { moved } = texts;
  let stateProblem: string | undefined;
  if (!options.dryRun && Object.keys(moved).length > 0) {
    try {
      // the mark goes first: cut here, a draft is marked with no text, never the other way
      recordMoves(cfg, moved);
    } catch (error) {
      stateProblem = problemOf(error);
      for (const [locale, moves] of Object.entries(moved)) {
        const blocked = moves.map(({ key, from }) => ({
          key,
          from: [from],
          blocked: true as const,
        }));
        (held[locale] ??= []).push(...blocked);
        (later[locale] ??= []).push(...moves.map(({ key }) => key));
      }
      moved = emptyCatalog();
    }
  }
  const words = textsOf(catalogs, moved);
  const pruneBlocked = options.prune === true && registry.parseErrors().length > 0;
  const pruned = options.prune
    ? pruneCatalogs(cfg, catalogs, registry, held)
    : emptyCatalog<string[]>();
  dropEmptyText(cfg, catalogs, pruned);
  const { added, replaced } = syncCatalogs(cfg, catalogs, registry);
  // an empty key would read later as one somebody cleared, and never get its words
  for (const [locale, keys] of Object.entries(later)) {
    for (const key of keys) if (!catalogs[locale]![key]) delete catalogs[locale]![key];
    const rest = (added[locale] ?? []).filter((key) => !keys.includes(key));
    if (rest.length > 0) added[locale] = rest;
    else delete added[locale];
  }
  for (const [locale, entries] of Object.entries(words)) Object.assign(catalogs[locale]!, entries);
  const result: SyncProjectResult = {
    registry,
    catalogs,
    messages: Object.keys(catalogs[cfg.sourceLocale] ?? emptyCatalog()).length,
    inCode: registry.messages().size,
    added,
    replaced,
    moved,
    kept: options.prune ? held : emptyCatalog(),
    pruned,
    pruneBlocked,
    findings: scanFindings(cfg, registry, replaced),
    written: emptyCatalog(),
    ...(stateProblem && { stateProblem }),
  };
  if (options.dryRun) return result;

  const changed = new Set([added, pruned, moved].flatMap((map) => Object.keys(map)));
  if (replaced.length > 0) changed.add(cfg.sourceLocale);
  const run = { added, pruned, replaced, words };
  for (const locale of cfg.locales) {
    // read again right before the write, and also where nothing is written: the state reads these
    catalogs[locale] = onDiskNow(cfg, locale, catalogs[locale] ?? emptyCatalog(), run);
    if (options.write === 'changed' && !changed.has(locale)) continue;
    result.written[locale] = writeCatalog(cfg, locale, catalogs[locale]);
  }
  // counted again: the source on disk may hold keys another process added meanwhile
  result.messages = Object.keys(catalogs[cfg.sourceLocale] ?? emptyCatalog()).length;
  writeDts(cfg, catalogs[cfg.sourceLocale] ?? emptyCatalog());
  try {
    // a pruned key takes its draft along, and an edited source text marks its translations
    result.state = updateState(cfg, catalogs);
  } catch (error) {
    result.stateProblem = problemOf(error);
  }
  const news = lockNews(cfg, before);
  if (news) result.findings.push({ kind: 'lock', ...news });
  return result;
}

function problemOf(error: unknown): string {
  return (error as Error).message.replace(/^\[verbaly\] /, '');
}

// the words that move, taken while the key they leave is still there
function textsOf(catalogs: Catalogs, moved: Record<string, MovedText[]>): Catalogs {
  const out = emptyCatalog<Catalog>();
  for (const [locale, moves] of Object.entries(moved)) {
    const texts = (out[locale] = emptyCatalog());
    for (const { key, from } of moves) texts[key] = catalogs[locale]![from]!;
  }
  return out;
}

interface RunChanges {
  added: Record<string, string[]>;
  pruned: Record<string, string[]>;
  replaced: ReplacedText[];
  words: Catalogs;
}

// the file as it is now plus what this run changed: another process may have written it since
function onDiskNow(cfg: ResolvedConfig, locale: string, mine: Catalog, run: RunChanges): Catalog {
  if (!existsSync(catalogPath(cfg, locale))) return mine;
  const now = readCatalog(cfg, locale);
  for (const key of own(run.pruned, locale) ?? []) delete now[key];
  const source = locale === cfg.sourceLocale;
  const keys = [...(own(run.added, locale) ?? [])];
  if (source) keys.push(...run.replaced.map((entry) => entry.key));
  for (const key of keys) {
    const text = own(mine, key);
    if (text === undefined) continue;
    // the code owns a source text; a new key's '' never covers a translation that landed meanwhile
    if (source || own(now, key) === undefined) now[key] = text;
  }
  for (const [key, text] of Object.entries(own(run.words, locale) ?? {})) {
    if (!own(now, key)) now[key] = text;
  }
  return now;
}

// a file can change on disk unseen by a registry built over time: a checkout, another terminal
function confirmFromDisk(cfg: ResolvedConfig, catalogs: Catalogs, registry: MessageRegistry): void {
  const source = catalogs[cfg.sourceLocale] ?? emptyCatalog();
  const stale = new Set<string>();
  for (const [key, msg] of registry.messages()) {
    if (own(source, key) !== msg.message) stale.add(msg.file);
  }
  for (const file of stale) {
    let code: string;
    try {
      code = readFileSync(file, 'utf8');
    } catch {
      registry.remove(file);
      continue;
    }
    registry.update(file, analyzeFile(code, file));
  }
}
