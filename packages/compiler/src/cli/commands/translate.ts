import type { ResolvedConfig } from '../../config/config';
import { formatFinding } from '../../gate/findings';
import { formatRejected } from '../../gate/validate';
import { formatTranslateFailures, type TranslateProgress } from '../../exchange/translate';
import { translateProject } from '../../project/translate';
import { counted } from '../../util/text';
import { csv, type CliValues } from '../args';
import { fail, say, sayDraftsNext, warn } from '../output';

export async function translateCommand(cfg: ResolvedConfig, values: CliValues): Promise<void> {
  const dryRun = values['dry-run'];
  const result = await translateProject(cfg, {
    locales: csv(values.locales),
    dryRun,
    model: values.model,
    onProgress: reportProgress,
  });

  if (dryRun) {
    const entries = Object.entries(result.pending);
    if (entries.length === 0) {
      say('[verbaly] nothing to translate ✓');
      return;
    }
    for (const [locale, keys] of entries) {
      say(`  ${locale}: ${keys.length} missing: ${keys.join(', ')}`);
    }
    return;
  }

  for (const [locale, keys] of Object.entries(result.written)) {
    say(`  ${locale}: +${keys.length} translated (draft)`);
  }
  for (const [locale, keys] of Object.entries(result.kept)) {
    say(`  ${locale}: ${counted(keys.length, 'message')} kept as written while this ran`);
  }
  // a write that brought the lock into being is said once, where it happened
  if (result.lock) say(`  ${formatFinding({ kind: 'lock', ...result.lock }, cfg.root)}`);
  for (const [locale, reasons] of Object.entries(result.reasons)) {
    for (const line of formatRejected(locale, reasons)) warn(`  ${line}`);
  }
  for (const line of formatTranslateFailures(result.failed)) fail(line);
  if (result.failed.length > 0) process.exitCode = 1;
  if (Object.keys(result.written).length > 0) sayDraftsNext(cfg);
  const quiet = [result.written, result.kept, result.invalid].every(
    (record) => Object.keys(record).length === 0,
  );
  if (quiet && result.failed.length === 0) say('[verbaly] nothing to translate ✓');
}

// a translate run is minutes of network: say what landed as it lands, never only at the end
function reportProgress(progress: TranslateProgress): void {
  const head = `  ${progress.locale} ${progress.batch}/${progress.batches}`;
  if (progress.error) warn(`${head}: failed (${progress.error}), continuing`);
  else say(`${head}: ${counted(progress.keys, 'message')}`);
}
