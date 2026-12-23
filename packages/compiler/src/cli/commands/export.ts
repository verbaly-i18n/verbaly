import { loadCatalogs } from '../../catalog/catalog';
import type { ResolvedConfig } from '../../config/config';
import { exportCatalogs, isMobileFormat, type ExportFormat } from '../../exchange/exchange';
import { collectOrigins, extractProject } from '../../scan/extract';
import { shippedCatalogs } from '../../scan/sync';
import { counted } from '../../util/text';
import { csv, type CliValues } from '../args';
import { fail, say, warn } from '../output';

// enough keys to recognize what they share
const SHOWN = 5;

export async function exportCommand(cfg: ResolvedConfig, values: CliValues): Promise<void> {
  const format = (values.format ?? 'xliff') as ExportFormat;
  if (!['xliff', 'csv', 'excel', 'po', 'android-xml', 'ios-strings'].includes(format)) {
    fail(
      `[verbaly] unknown format "${values.format}", use xliff, csv, excel, po, android-xml or ios-strings`,
    );
    process.exitCode = 1;
    return;
  }
  if (values.missing && isMobileFormat(format)) {
    fail(
      `[verbaly] --missing is for translator formats (xliff, csv, excel, po): ${format} already skips untranslated keys so the app falls back to the source locale`,
    );
    process.exitCode = 1;
    return;
  }
  const registry = await extractProject(cfg);
  // a translator gets the text that ships, never a catalog the code has since moved past
  const shipped = shippedCatalogs(cfg, loadCatalogs(cfg), registry, { newKeys: false });
  const result = exportCatalogs(cfg, shipped, {
    locales: csv(values.locales),
    format,
    out: values.out,
    missing: values.missing,
    // mobile formats are delivery-only: no translator reads where a text lives
    origins: isMobileFormat(format) ? undefined : await collectOrigins(cfg, registry),
  });
  if (result.files.length === 0) {
    say('[verbaly] no target locales to export (add locales to your config)');
    return;
  }
  const note = isMobileFormat(result.format) ? 'untranslated skipped' : 'untranslated';
  say(
    `[verbaly] exported ${counted(result.files.length, 'locale')} (${result.format}) → ${result.dir}`,
  );
  for (const file of result.files) {
    say(
      `  ${file.locale}: ${counted(file.total, 'message')} (${file.untranslated} ${note}) → ${file.path}`,
    );
  }
  if (result.syntax.length > 0) {
    const platform = result.format === 'ios-strings' ? 'iOS' : 'Android';
    const rest = result.syntax.length - SHOWN;
    const keys = `${result.syntax.slice(0, SHOWN).join(', ')}${rest > 0 ? ` and ${rest} more` : ''}`;
    warn(
      `[verbaly] ${counted(result.syntax.length, 'message')} with Verbaly's syntax (a {param}, variants, a tag): ${platform} shows it as written unless your app fills it in (${keys})`,
    );
  }
}
