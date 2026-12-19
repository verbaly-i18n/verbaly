import { loadCatalogs } from '../../catalog/catalog';
import { readState } from '../../catalog/lock';
import type { ResolvedConfig } from '../../config/config';
import { formatStatusResult, status } from '../../gate/status';
import { extractProject } from '../../scan/extract';
import type { CliValues } from '../args';
import { say, warn } from '../output';

export async function statusCommand(cfg: ResolvedConfig, values: CliValues): Promise<void> {
  const registry = await extractProject(cfg);
  const { state, problem } = readState(cfg);
  if (problem) {
    warn(`[verbaly] ${problem}, so drafts and outdated translations are not counted`);
  }
  const { drafts, fingerprints, approvedByAgent } = state;
  const result = status(cfg, loadCatalogs(cfg), registry, drafts, fingerprints, approvedByAgent);
  if (values.json) console.log(JSON.stringify(result));
  else say(formatStatusResult(result));
}
