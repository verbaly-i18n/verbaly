import type { ResolvedConfig } from '../../config/config';
import { formatWrapResult, wrapProject } from '../../scan/wrap';
import { counted } from '../../util/text';
import type { CliValues } from '../args';
import { say } from '../output';

export async function wrapCommand(cfg: ResolvedConfig, values: CliValues): Promise<void> {
  const write = values.write === true;
  const result = await wrapProject(cfg, { write });
  const report = formatWrapResult(result, write);
  if (result.wrapped.length === 0 && result.skipped.length === 0) {
    const sign = result.outside.length === 0 ? ' ✓' : '';
    say(`[verbaly] nothing to wrap (${counted(result.files, 'file')} scanned)${sign}`);
    for (const line of report.lines) say(line);
    return;
  }
  const note = write ? '' : ' (report only, use --write to apply)';
  say(`[verbaly] ${report.counts}${note}`);
  for (const line of report.lines) say(line);
  if (result.blocked.length > 0) {
    say('  next: make t reach those texts, run verbaly wrap --write again, then verbaly extract');
  } else if (write && report.files > 0) {
    say('  next: run verbaly extract');
  }
}
