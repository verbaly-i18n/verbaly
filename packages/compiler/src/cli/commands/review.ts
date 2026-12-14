import { loadCatalogs } from '../../catalog/catalog';
import { acceptOutdated, outdatedTranslations, unreadDrafts } from '../../catalog/state';
import { clearDrafts, loadState, saveState, stateFile, type Drafts } from '../../catalog/lock';
import { targetLocales, type ResolvedConfig } from '../../config/config';
import { formatFinding } from '../../gate/findings';
import { approveAsAgent, formatAgentApproval } from '../../project/approve';
import { extractProject } from '../../scan/extract';
import { shippedCatalogs } from '../../scan/sync';
import { counted, truncate } from '../../util/text';
import type { CliValues } from '../args';
import { byLocale, sayLockNews } from '../output';

// an agent names what it read: a language whole, or every language, is nothing it can have read
async function approveByAgent(
  cfg: ResolvedConfig,
  values: CliValues,
  keys: string[],
): Promise<void> {
  const targets = targetLocales(cfg);
  const locale = values.locale ?? (targets.length === 1 ? targets[0]! : undefined);
  const asked = !values.approve
    ? '--agent goes with --approve'
    : !locale
      ? 'an agent approves one language at a time, add --locale'
      : keys.length === 0
        ? 'an agent approves the translations it read again, so name their keys'
        : undefined;
  if (asked) {
    console.error(
      `[verbaly] ${asked}\n    fix: npx verbaly review <keys…> --locale <language> --approve --agent`,
    );
    process.exitCode = 1;
    return;
  }
  const reads = keys.map((key) => ({ key }));
  const result = approveAsAgent(cfg, locale!, reads, await extractProject(cfg));
  for (const line of formatAgentApproval(locale!, result)) console.log(`  ${line}`);
  if (result.lock) {
    console.log(`  ${formatFinding({ kind: 'lock', ...result.lock }, cfg.root)}`);
  }
  console.log(`[verbaly] ${counted(result.approved.length, 'translation')} approved by an agent`);
}

export async function reviewCommand(
  cfg: ResolvedConfig,
  values: CliValues,
  positionals: string[],
): Promise<void> {
  if (values.agent) return approveByAgent(cfg, values, positionals.slice(1));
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
    console.log(
      `[verbaly] ${counted(unseen, 'more translation')} approved by an agent and read by no person (Verbaly Studio shows them: npx @verbaly/studio)`,
    );
  };

  if (drafts.length === 0 && outdated.length === 0) {
    console.log('[verbaly] nothing awaiting review ✓');
    sayUnseen();
    return;
  }

  if (values.approve) {
    // an outdated text is on the list, so approving the list is a reading of it as well
    const listed = new Set(outdated.map(({ locale, key }) => `${locale}:${key}`));
    const also = only.size ? [] : settled.filter((it) => listed.has(`${it.locale}:${it.key}`));
    for (const [locale, keys] of byLocale([...drafts, ...also])) {
      clearDrafts(state.drafts, locale, keys);
      console.log(`  ${locale}: ${keys.length} approved`);
    }
    // a person read the old translation against the new source and kept it
    acceptOutdated(cfg, shipped, state.fingerprints, outdated);
    for (const [locale, keys] of byLocale(outdated)) {
      console.log(`  ${locale}: ${keys.length} kept for the new source text`);
    }
    const lockBefore = stateFile(cfg);
    saveState(cfg, state);
    sayLockNews(cfg, lockBefore);
    // a draft can be outdated as well, and it is still one translation reviewed
    const reviewed = new Set([...drafts, ...outdated].map(({ locale, key }) => `${locale}:${key}`));
    console.log(`[verbaly] ${counted(reviewed.size, 'translation')} marked reviewed ✓`);
    return;
  }

  // a key alone cannot be judged: each line shows the text that ships and its translation
  const source = shipped[cfg.sourceLocale] ?? {};
  const show = (locale: string, keys: string[]): void => {
    console.log(`  ${locale}:`);
    for (const key of keys) {
      const translated = catalogs[locale]?.[key] ?? '';
      console.log(
        `    ${key}: "${truncate(source[key] ?? '', 60)}" → "${truncate(translated, 60)}"`,
      );
    }
  };
  if (drafts.length > 0) {
    console.log(
      `[verbaly] ${counted(drafts.length, 'machine translation')} awaiting review (--approve to accept)`,
    );
    for (const [locale, keys] of byLocale(drafts)) show(locale, keys);
  }
  if (outdated.length > 0) {
    console.log(
      `[verbaly] ${counted(outdated.length, 'translation')} written for an older source text (update them, or --approve keeps them)`,
    );
    for (const [locale, keys] of byLocale(outdated)) show(locale, keys);
  }
  sayUnseen();
}
