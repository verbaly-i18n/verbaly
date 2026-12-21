import { migrateCatalogs } from '../../catalog/migrate';
import { STATE_FILE, stateFile } from '../../catalog/lock';
import type { ResolvedConfig } from '../../config/config';
import { counted } from '../../util/text';
import type { CliValues } from '../args';
import { say, sayLockNews } from '../output';

export async function migrateCommand(cfg: ResolvedConfig, values: CliValues): Promise<void> {
  const lockBefore = stateFile(cfg);
  const result = migrateCatalogs(cfg, { write: values.write, plurals: values.plurals });
  const from = result.detected.length ? result.detected.join(', ') : 'no known i18n library';
  const changes = result.braces.length + result.plurals.length;
  // said every time: a run that converts nothing must not read as one that skipped a language
  const before = result.remembered.length
    ? `, ${counted(result.remembered.length, 'language')} converted before`
    : '';
  if (changes === 0 && result.skipped.length === 0) {
    say(`[verbaly] catalogs need nothing (${from}${before}) ✓`);
    return;
  }
  const verb = values.write ? 'ported' : 'would port';
  const note = values.write ? '' : ' (report only, use --write to apply)';
  say(
    changes === 0
      ? `[verbaly] nothing in ${from}${before} converts on its own`
      : `[verbaly] ${verb} ${counted(changes, 'message')} from ${from}${before}${note}`,
  );
  for (const entry of result.braces) {
    say(`  ${entry.locale} ${entry.key}  ${entry.before} → ${entry.after}`);
  }
  for (const entry of result.plurals) {
    say(`  ${entry.locale} ${entry.key}  ${entry.from.join(' + ')} → ${entry.after}`);
  }
  if (!values.plurals && changes > 0) {
    say('  --plurals also merges _one/_other into one message with variants');
  }
  if (result.skipped.length > 0) {
    say('  needs a human:');
    for (const entry of result.skipped) {
      say(`  ${entry.locale} ${entry.key}  ${entry.reason}`);
    }
  }
  if (values.write && result.braces.length > 0) {
    say(
      `  ${STATE_FILE} remembers the converted languages, so a later run never reads them as i18next again`,
    );
  }
  sayLockNews(cfg, lockBefore);
  if (values.write) say('  next: run verbaly check');
}
