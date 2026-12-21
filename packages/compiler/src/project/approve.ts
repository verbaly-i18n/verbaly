import { emptyCatalog, loadCatalogs, own, type Catalogs } from '../catalog/catalog';
import {
  fingerprint,
  loadState,
  lockNews,
  saveState,
  stateFile,
  type LockEntry,
  type State,
} from '../catalog/lock';
import { markDrafts } from '../catalog/drafts';
import {
  acceptOutdated,
  effectiveDrafts,
  outdatedTranslations,
  unreadDrafts,
} from '../catalog/state';
import { findConfigFile, oneTarget, targetLocales, type ResolvedConfig } from '../config/config';
import { translationIssues } from '../gate/check';
import { triageLocale } from '../gate/triage';
import type { MessageRegistry } from '../scan/registry';
import { shippedCatalogs } from '../scan/sync';
import { counted } from '../util/text';

const OLDER = 'the source text changed after it was written';

// one translation an agent read again, and the words it read
export interface AgentRead {
  key: string;
  text?: string;
}

export interface HeldDraft {
  key: string;
  reasons: string[];
}

export interface AgentApproval {
  approved: string[];
  // approved although something looked wrong, each with what: the person should hear about them
  overDoubts: HeldDraft[];
  // left as drafts because they cannot render what the source renders: write them again
  held: HeldDraft[];
  // the catalog holds other words than the ones that were read
  changed: string[];
  // nothing to approve: a person read it already, or it has no translation
  notDrafts: string[];
  lock?: LockEntry;
}

// the person gives this permission in a file everyone on the project sees, never in a chat
export function refuseWithoutPermission(cfg: ResolvedConfig): void {
  if (cfg.review === 'agent') return;
  const file = findConfigFile(cfg.root) ?? 'verbaly.config.json';
  const line = file.endsWith('.json') ? '"review": "agent"' : "review: 'agent'";
  throw new Error(
    `[verbaly] in this project a person approves translations, not an agent\n    fix: if the person asked you to approve them yourself, add ${line} to ${file}, tell them, and try again; otherwise leave the drafts to them, in \`npx verbaly studio\` or in their own terminal`,
  );
}

// what looks wrong in a draft, by language and key: nothing, for most
export function draftDoubts(
  cfg: ResolvedConfig,
  shipped: Catalogs,
  state: State,
  locales: string[] = targetLocales(cfg),
): Record<string, Record<string, string[]>> {
  const unread = effectiveDrafts(state.drafts, shipped);
  const source = shipped[cfg.sourceLocale] ?? emptyCatalog();
  const outdated = new Set(
    outdatedTranslations(cfg, shipped, state.fingerprints).map(
      ({ locale, key }) => `${locale}\u0000${key}`,
    ),
  );
  const out = emptyCatalog<Record<string, string[]>>();
  for (const locale of locales) {
    const signals = triageLocale(cfg, shipped, locale, unread);
    const doubts: Record<string, string[]> = (out[locale] = emptyCatalog());
    for (const key of own(unread, locale) ?? []) {
      const reasons = [
        ...translationIssues(locale, shipped[locale]![key]!, own(source, key)).map(
          ({ message }) => message,
        ),
        ...(outdated.has(`${locale}\u0000${key}`) ? [OLDER] : []),
        ...(own(signals, key) ?? []).map(({ text }) => text),
      ];
      if (reasons.length) doubts[key] = reasons;
    }
  }
  return out;
}

// The agent decides on the texts it names, or on all that wait: only one that breaks is held.
export function approveAsAgent(
  cfg: ResolvedConfig,
  locale: string,
  reads: AgentRead[] | undefined,
  registry: MessageRegistry,
): AgentApproval {
  refuseWithoutPermission(cfg);
  oneTarget(cfg, locale);
  const state = loadState(cfg);
  const catalogs = loadCatalogs(cfg);
  const drafts = new Set(own(effectiveDrafts(state.drafts, catalogs), locale) ?? []);
  const shipped = shippedCatalogs(cfg, catalogs, registry, { newKeys: false });
  const doubts = draftDoubts(cfg, shipped, state, [locale])[locale]!;

  const older = outdatedTranslations(cfg, shipped, state.fingerprints).filter(
    (entry) => entry.locale === locale,
  );
  const old = new Set(older.map(({ key }) => key));
  const source = shipped[cfg.sourceLocale] ?? emptyCatalog();

  const result: AgentApproval = {
    approved: [],
    overDoubts: [],
    held: [],
    changed: [],
    notDrafts: [],
  };
  const prints = ((state.approvedByAgent ??= emptyCatalog())[locale] ??= emptyCatalog());
  const kept: typeof older = [];
  const waiting = own(unreadDrafts(cfg, catalogs, state).waiting, locale) ?? [];
  const asked: AgentRead[] = reads ?? [...waiting, ...old].map((key) => ({ key }));
  for (const { key, text } of new Map(asked.map((read) => [read.key, read])).values()) {
    const now = own(catalogs[locale] ?? {}, key);
    // one a person read for an older source is the agent's to keep, as it would be a person's
    if (!now || !(drafts.has(key) || old.has(key))) {
      result.notDrafts.push(key);
      continue;
    }
    if (text !== undefined && text !== now) {
      result.changed.push(key);
      continue;
    }
    // approving changes nothing on the page of one that cannot render
    const breaks = translationIssues(locale, shipped[locale]?.[key] ?? now, own(source, key))
      .filter(({ severity }) => severity === 'error')
      .map(({ message }) => message);
    if (breaks.length) {
      result.held.push({ key, reasons: breaks });
      continue;
    }
    const reasons = own(doubts, key) ?? (old.has(key) ? [OLDER] : []);
    if (reasons.length) result.overDoubts.push({ key, reasons });
    // no person read it next to this source, so it is a draft an agent approved
    if (!drafts.has(key)) markDrafts(state.drafts, locale, [key]);
    if (old.has(key)) kept.push({ locale, key });
    prints[key] = fingerprint(now);
    result.approved.push(key);
  }
  acceptOutdated(cfg, shipped, state.fingerprints, kept);
  if (result.approved.length) {
    const before = stateFile(cfg);
    saveState(cfg, state);
    const lock = lockNews(cfg, before);
    if (lock) result.lock = lock;
  }
  return result;
}

// the CLI and verbaly_approve say one approval in the same words
export function formatAgentApproval(locale: string, result: AgentApproval): string[] {
  const { approved, overDoubts, held, changed, notDrafts } = result;
  const lines: string[] = [];
  const each = (list: HeldDraft[]) =>
    list.map(({ key, reasons }) => `  ${key}: ${reasons.join('; ')}`);
  if (approved.length) {
    lines.push(`${locale}: ${approved.length} approved by an agent, and no person has read them`);
  }
  if (overDoubts.length) {
    lines.push(
      `${locale}: ${overDoubts.length} of them over a doubt, so tell the person which and why:`,
      ...each(overDoubts),
    );
  }
  if (held.length) {
    lines.push(
      `${locale}: ${counted(held.length, 'draft')} not approved, because it cannot render: write it again`,
      ...each(held),
    );
  }
  if (changed.length) {
    lines.push(`${locale}: changed since you read them, read them again: ${changed.join(', ')}`);
  }
  if (notDrafts.length) {
    lines.push(`${locale}: not waiting for review, nothing to approve: ${notDrafts.join(', ')}`);
  }
  return lines;
}
