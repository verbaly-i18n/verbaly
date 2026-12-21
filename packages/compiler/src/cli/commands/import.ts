import { loadCatalogs, writeCatalog } from '../../catalog/catalog';
import { recordTranslations, type TranslationWrite } from '../../catalog/state';
import { loadState, stateFile } from '../../catalog/lock';
import type { ResolvedConfig } from '../../config/config';
import { importCatalogs } from '../../exchange/exchange';
import { formatRejected } from '../../gate/validate';
import { approveAsAgent, formatAgentApproval } from '../../project/approve';
import { extractProject } from '../../scan/extract';
import { shippedCatalogs } from '../../scan/sync';
import { counted } from '../../util/text';
import type { CliValues } from '../args';
import { fail, say, sayDraftsNext, sayLockNews, warn } from '../output';

export async function importCommand(
  cfg: ResolvedConfig,
  values: CliValues,
  positionals: string[],
): Promise<void> {
  const files = positionals.slice(1);
  if (files.length === 0) {
    fail('[verbaly] import needs at least one file: verbaly import verbaly-export/es.xlf');
    process.exitCode = 1;
    return;
  }
  // an unreadable state writes nothing: a draft flag lost there would pass as reviewed
  if (!values['dry-run']) loadState(cfg);
  const registry = await extractProject(cfg);
  // checked against the text that ships, like check reads every translation
  const catalogs = shippedCatalogs(cfg, loadCatalogs(cfg), registry, { newKeys: false });
  const result = importCatalogs(cfg, catalogs, files, {
    locale: values.locale,
    overwrite: values.overwrite,
    dryRun: values['dry-run'],
  });
  for (const { file, from, to } of result.mapped) {
    say(`  ${file}: "${from}" read as ${to}`);
  }
  // a warning and exit 1, like a batch translate could not land: the file is skipped, not guessed
  for (const { file, locale, reason } of result.unmatched) {
    if (reason === 'undeclared') {
      warn(
        `  ${file}: "${locale}" is not one of this project's locales (${cfg.locales.join(', ')}), so nothing was imported from it`,
      );
      warn(
        `    fix: add ${locale} to locales in your verbaly config, or pass --locale with one of them`,
      );
    } else {
      warn(`  ${file}: "${locale}" is not a locale tag, so nothing was imported from it`);
      warn('    fix: pass --locale with the tag it stands for, like pt-BR');
    }
    process.exitCode = 1;
  }
  // a person's file clears the draft flag unless --draft, stamped with the source it carried
  const draft = values.draft === true || values.agent === true;
  const writes: TranslationWrite[] = [];
  if (!values['dry-run']) {
    for (const [locale, keys] of Object.entries(result.imported)) {
      const catalog = catalogs[locale] ?? {};
      const seen = result.sources[locale] ?? {};
      const entries = keys.map((key) => ({ key, text: catalog[key]!, source: seen[key] }));
      writes.push({ locale, entries, draft });
    }
  }
  const lockBefore = stateFile(cfg);
  const record = (): void => {
    if (writes.length > 0) recordTranslations(cfg, catalogs[cfg.sourceLocale] ?? {}, writes);
  };
  // a mark goes in before its text and comes off after it: cut between, nothing passes as read
  if (draft) record();
  for (const { locale } of writes) writeCatalog(cfg, locale, catalogs[locale] ?? {});
  if (!draft) record();
  // said once it is on disk: a save that throws leaves no line claiming an import
  const verb = values['dry-run'] ? 'would import' : 'imported';
  for (const [locale, keys] of Object.entries(result.imported)) {
    say(`  ${locale}: +${keys.length} ${verb}${draft ? ' (draft)' : ''}`);
  }
  sayLockNews(cfg, lockBefore);
  for (const [locale, keys] of Object.entries(result.skipped)) {
    say(`  ${locale}: ${keys.length} already translated, kept (use --overwrite to replace)`);
  }
  for (const [locale, keys] of Object.entries(result.unfinished)) {
    warn(
      `  ${locale}: ${keys.length} left out, the file marks them as not translated yet: ${keys.join(', ')}`,
    );
  }
  for (const [locale, reasons] of Object.entries(result.rejected)) {
    for (const line of formatRejected(locale, reasons)) warn(`  ${line}`);
    // what was fine is saved, and a script still has to hear that some of it was not
    process.exitCode = 1;
  }
  for (const [locale, keys] of Object.entries(result.unknown)) {
    warn(
      `  ${locale}: ${counted(keys.length, 'unknown key')} ignored (not in the source catalog): ${keys.join(', ')}`,
    );
  }
  if (Object.keys(result.imported).length === 0) {
    const refused = [result.rejected, result.unfinished].some((left) => Object.keys(left).length);
    if (refused) fail('[verbaly] nothing was imported');
    else if (result.unmatched.length === 0) say('[verbaly] nothing to import ✓');
  } else if (values['dry-run']) {
    return;
  } else if (values.agent && cfg.review === 'agent') {
    // saved and approved in one step: the project gave that permission in its config
    for (const { locale, entries } of writes) {
      const approval = approveAsAgent(cfg, locale, entries, registry);
      for (const line of formatAgentApproval(locale, approval)) say(`  ${line}`);
    }
  } else if (draft) {
    sayDraftsNext(cfg);
  }
}
