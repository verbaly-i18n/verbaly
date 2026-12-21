import { loadCatalogs, readCatalog, writeCatalog } from '../../catalog/catalog';
import { isPseudo, pseudoCatalogs } from '../../catalog/pseudo';
import { PSEUDO_LOCALE, type ResolvedConfig } from '../../config/config';
import { extractProject } from '../../scan/extract';
import { shippedCatalogs } from '../../scan/sync';
import { counted } from '../../util/text';
import type { CliValues } from '../args';
import { fail, say } from '../output';

export async function pseudoCommand(cfg: ResolvedConfig, values: CliValues): Promise<void> {
  const locale = values.locale ?? PSEUDO_LOCALE;
  // read from the disk: a language this run was not asked about has a file to lose too
  if (locale === cfg.sourceLocale || !isPseudo(readCatalog(cfg, locale))) {
    fail(
      `[verbaly] ${locale} is a language of this project, and pseudo would write over its texts\n    fix: npx verbaly pseudo --locale en-XB, or any name no language has`,
    );
    process.exitCode = 1;
    return;
  }
  // the text that ships is the one QA has to see stretched, never a catalog the code moved past
  const catalogs = shippedCatalogs(cfg, loadCatalogs(cfg), await extractProject(cfg), {
    newKeys: false,
  });
  const keys = pseudoCatalogs(cfg, catalogs, locale);
  writeCatalog(cfg, locale, catalogs[locale] ?? {});
  say(`[verbaly] ${counted(keys.length, 'message')} pseudo-localized → ${locale}`);
}
