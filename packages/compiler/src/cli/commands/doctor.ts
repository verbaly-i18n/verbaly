import type { ResolvedConfig } from '../../config/config';
import { doctor, formatDoctorEntry, formatDoctorHealth } from '../../project/doctor';
import { counted } from '../../util/text';
import { fail, say, warn } from '../output';

export async function doctorCommand(cfg: ResolvedConfig): Promise<void> {
  const result = await doctor(cfg);
  say(`[verbaly] doctor: ${counted(result.entries.length, 'check')}`);
  for (const entry of result.entries) {
    const line = formatDoctorEntry(entry);
    if (entry.level === 'error') fail(line);
    else if (entry.level === 'warn') warn(line);
    else say(line);
  }
  if (result.ok) {
    say(`[verbaly] ${formatDoctorHealth(result)} ✓`);
  } else {
    fail('[verbaly] doctor found problems');
    process.exitCode = 1;
  }
}
