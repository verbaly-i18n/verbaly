import { loadCatalogs } from '../../catalog/catalog';
import { acceptOutdated, outdatedTranslations, unreadDrafts } from '../../catalog/state';
import { clearDrafts, loadState, saveState, stateFile, type Drafts } from '../../catalog/lock';
import { targetLocales, type ResolvedConfig } from '../../config/config';
import { formatFinding } from '../../gate/findings';
import {
  approveAsAgent,
  formatAgentApproval,
  refuseWithoutPermission,
} from '../../project/approve';
import { extractProject } from '../../scan/extract';
import { shippedCatalogs } from '../../scan/sync';
import { isAgent } from '../../util/agent';
import { counted, truncate } from '../../util/text';
import type { CliValues } from '../args';
import { byLocale, fail, say, sayLockNews } from '../output';

// an agent signs as one: everything that waits, or the keys and the language it names
async function approveByAgent(
  cfg: ResolvedConfig,
  values: CliValues,
  keys: string[],
): Promise<void> {
  if (!values.approve) {
    fail('[verbaly] --agent goes with --approve\n    fix: npx verbaly review --approve --agent');
    process.exitCode = 1;
    return;
  }
  refuseWithoutPermission(cfg);
  const registry = await extractProject(cfg);
  const reads = keys.length > 0 ? keys.map((key) => ({ key })) : undefined;
  const lines: string[] = [];
  const idle: string[] = [];
  let approved = 0;
  for (const locale of values.locale ? [values.locale] : targetLocales(cfg)) {
    const result = approveAsAgent(cfg, locale, reads, registry);
    approved += result.approved.length;
    const said = result.approved.length + result.held.length > 0 ? lines : idle;
    said.push(...formatAgentApproval(locale, result));
    if (result.lock) lines.push(formatFinding({ kind: 'lock', ...result.lock }, cfg.root));
  }
  // a key that waits in one language is no news in the others; one that waits in none is
  if (lines.length === 0) lines.push(...idle);
  for (const line of lines) say(`  ${line}`);
  say(
    lines.length === 0
      ? '[verbaly] nothing awaiting review ✓'
      : `[verbaly] ${counted(approved, 'translation')} approved by an agent`,
  );
}

export async function reviewCommand(
  cfg: ResolvedConfig,
  values: CliValues,
  positionals: string[],
): Promise<void> {
  // signed as a person, a text nobody read would pass for one somebody did
  if (values.agent || (values.approve && isAgent())) {
    return approveByAgent(cfg, values, positionals.slice(1));
  }
  const registry = await extractProject(cfg);
  const catalogs = loadCatalogs(cfg);
  // outdated against the text that ships, the one status and check count it against
  const shipped = shippedCatalogs(cfg, catalogs, registry);
  const state = loadState(cfg);
  const only = new Set(positionals.slice(1));
  const wanted = ({ locale, key }: { locale: string; key: string }): boolean =>
    (!values.locale || locale === values.locale) && (only.size === 0 || only.has(key));
  const { waiting, byAgent } = unreadDrafts(cfg, catalogs, state);
  const entries = (drafts: Drafts): { locale: string; key: string }[] =>
    Object.entries(drafts)
      .flatMap(([locale, keys]) => keys.map((key) => ({ locale, key })))
      .filter(wanted);
  const settled = entries(byAgent);
  // a key named is a text asked about, so it is shown and approved whoever approved it before
  const drafts = [...entries(waiting), ...(only.size ? settled : [])];
  const outdated = outdatedTranslations(cfg, shipped, state.fingerprints).filter(wanted);

  const unseen = only.size ? 0 : settled.length;
  // said on every run: no person has read them, and this list leaves them out
  const sayUnseen = (): void => {
    if (unseen === 0) return;
    say(
      `[verbaly] ${counted(unseen, 'more translation')} approved by an agent and read by no person (\`npx verbaly studio\` shows them)`,
    );
  };

  if (drafts.length === 0 && outdated.length === 0) {
    say('[verbaly] nothing awaiting review ✓');
    sayUnseen();
    return;
  }

  if (values.approve) {
    // an outdated text is on the list, so approving the list is a reading of it as well
    const listed = new Set(outdated.map(({ locale, key }) => `${locale}:${key}`));
    const also = only.size ? [] : settled.filter((it) => listed.has(`${it.locale}:${it.key}`));
    for (const [locale, keys] of byLocale([...drafts, ...also])) {
      clearDrafts(state.drafts, locale, keys);
      say(`  ${locale}: ${keys.length} approved`);
    }
    // a person read the old translation against the new source and kept it
    acceptOutdated(cfg, shipped, state.fingerprints, outdated);
    for (const [locale, keys] of byLocale(outdated)) {
      say(`  ${locale}: ${keys.length} kept for the new source text`);
    }
    const lockBefore = stateFile(cfg);
    saveState(cfg, state);
    sayLockNews(cfg, lockBefore);
    // a draft can be outdated as well, and it is still one translation reviewed
    const reviewed = new Set([...drafts, ...outdated].map(({ locale, key }) => `${locale}:${key}`));
    say(`[verbaly] ${counted(reviewed.size, 'translation')} marked reviewed ✓`);
    return;
  }

  // a key alone cannot be judged: each line shows the text that ships and its translation
  const source = shipped[cfg.sourceLocale] ?? {};
  const show = (locale: string, keys: string[]): void => {
    say(`  ${locale}:`);
    for (const key of keys) {
      const translated = catalogs[locale]?.[key] ?? '';
      say(`    ${key}: "${truncate(source[key] ?? '', 60)}" → "${truncate(translated, 60)}"`);
    }
  };
  if (drafts.length > 0) {
    say(
      `[verbaly] ${counted(drafts.length, 'machine translation')} awaiting review (--approve to accept, \`npx verbaly studio\` to read them in a browser)`,
    );
    for (const [locale, keys] of byLocale(drafts)) show(locale, keys);
  }
  if (outdated.length > 0) {
    say(
      `[verbaly] ${counted(outdated.length, 'translation')} written for an older source text (update them, or --approve keeps them)`,
    );
    for (const [locale, keys] of byLocale(outdated)) show(locale, keys);
  }
  sayUnseen();
}
