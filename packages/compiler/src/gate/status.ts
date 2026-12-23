import { emptyCatalog, type Catalogs } from '../catalog/catalog';
import type { ResolvedConfig } from '../config/config';
import { unreadDrafts } from '../catalog/state';
import type { AgentApprovals, Drafts, Fingerprints } from '../catalog/lock';
import type { MessageRegistry } from '../scan/registry';
import { counted } from '../util/text';
import { check, flatViews, type CheckResult } from './check';

export interface LocaleStatus {
  locale: string;
  translated: number;
  total: number;
  // machine text that waits for a person
  drafts: number;
  // machine text an agent approved, counted only where the config lets it
  approvedByAgent: number;
  broken: number;
  outdated: number;
}

export interface StatusResult {
  messages: number;
  source: string;
  locales: LocaleStatus[];
}

// coverage overview for humans; check stays the CI gate, and the one that judges a text
export function status(
  cfg: ResolvedConfig,
  catalogs: Catalogs,
  registry: MessageRegistry,
  drafts: Drafts = emptyCatalog(),
  fingerprints: Fingerprints = emptyCatalog(),
  approvedByAgent: AgentApprovals = emptyCatalog(),
  // the check of these same catalogs, for a caller that already ran it
  checked: Pick<CheckResult, 'broken' | 'outdated'> = check(cfg, catalogs, registry, fingerprints),
): StatusResult {
  const extracted = registry.messages();
  const flat = flatViews(cfg, catalogs);
  const source = flat[cfg.sourceLocale] ?? {};
  const needed = new Set<string>([...extracted.keys(), ...Object.keys(source)]);
  const { waiting, byAgent } = unreadDrafts(cfg, flat, { drafts, approvedByAgent });

  const locales: LocaleStatus[] = [];
  for (const locale of cfg.locales) {
    if (locale === cfg.sourceLocale) continue;
    const catalog = flat[locale] ?? {};
    let translated = 0;
    for (const key of needed) {
      if (catalog[key]) translated += 1;
    }
    // a text can break in several ways, and it is one text
    const broken = new Set<string>();
    for (const entry of checked.broken) {
      if (entry.locale === locale && entry.severity === 'error') broken.add(entry.key);
    }
    locales.push({
      locale,
      translated,
      total: needed.size,
      drafts: waiting[locale]?.length ?? 0,
      approvedByAgent: byAgent[locale]?.length ?? 0,
      broken: broken.size,
      outdated: checked.outdated.filter((entry) => entry.locale === locale).length,
    });
  }
  return { messages: needed.size, source: cfg.sourceLocale, locales };
}

export function formatStatusResult(result: StatusResult): string {
  const lines = [`[verbaly] ${counted(result.messages, 'message')} · source: ${result.source}`];
  if (result.locales.length === 0) {
    lines.push('  no target locales (add locales to your config)');
    return lines.join('\n');
  }
  for (const row of result.locales) {
    const { locale, translated, total, drafts, approvedByAgent, broken, outdated } = row;
    const pct = total === 0 ? 100 : Math.floor((translated / total) * 100);
    const mark = translated === total && broken === 0 && outdated === 0 ? ' ✓' : '';
    const notes = [
      drafts > 0 ? `${drafts} unreviewed` : '',
      approvedByAgent > 0 ? `${approvedByAgent} approved by an agent` : '',
      broken > 0 ? `${broken} broken` : '',
      outdated > 0 ? `${outdated} outdated` : '',
    ].filter(Boolean);
    const note = notes.length > 0 ? `, ${notes.join(', ')}` : '';
    lines.push(`  ${locale}: ${translated}/${total} translated (${pct}%${note})${mark}`);
  }
  return lines.join('\n');
}
