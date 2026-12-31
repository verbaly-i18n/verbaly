import { loadCatalogs, type Catalogs } from '../../catalog/catalog';
import { unreadDrafts } from '../../catalog/state';
import { loadState, readState, type State } from '../../catalog/lock';
import type { ResolvedConfig } from '../../config/config';
import { check, relativeCheck } from '../../gate/check';
import {
  checkNextSteps,
  formatCheckResult,
  formatCheckWarnings,
  githubCheckAnnotations,
} from '../../gate/report';
import { extractProject } from '../../scan/extract';
import type { MessageRegistry } from '../../scan/registry';
import { counted } from '../../util/text';
import type { CliValues } from '../args';
import { byLocale, fail, say, warn } from '../output';

export async function checkCommand(cfg: ResolvedConfig, values: CliValues): Promise<void> {
  const reporter = values.reporter ?? 'text';
  if (reporter !== 'text' && reporter !== 'github') {
    fail(`[verbaly] unknown reporter "${values.reporter}", use text or github`);
    process.exitCode = 1;
    return;
  }
  if (values.json && values.reporter) {
    fail('[verbaly] --json and --reporter are two formats of the same answer, use one');
    process.exitCode = 1;
    return;
  }
  const registry = await extractProject(cfg);
  const catalogs = loadCatalogs(cfg);
  if (values.json) return printJson(cfg, values, catalogs, registry);
  const state = checkState(cfg, values.drafts === true || values.outdated === true);
  const result = check(cfg, catalogs, registry, state.fingerprints);
  // opt-in: unreviewed machine translations and outdated ones block the merge too
  const unreviewed = values.drafts ? unreadDrafts(cfg, catalogs, state).waiting : {};
  const outdated = values.outdated ? result.outdated : [];
  const gated = { outdatedFails: values.outdated === true };
  // the annotations carry both severities, so they print whether the gate passes or not
  if (reporter === 'github') {
    for (const line of githubCheckAnnotations(result, registry, cfg, gated)) {
      console.error(line);
    }
  } else {
    const warnings = formatCheckWarnings(result, cfg.root, gated);
    if (warnings) warn(`[verbaly] warnings (the gate still passes)\n${warnings}`);
  }

  const awaiting = [
    ...Object.entries(unreviewed).map(
      ([locale, keys]) => `  [${locale}] ${keys.length} unreviewed: ${keys.join(', ')}`,
    ),
    ...byLocale(outdated).map(
      ([locale, keys]) => `  [${locale}] ${keys.length} outdated: ${keys.join(', ')}`,
    ),
  ];
  if (result.ok && awaiting.length === 0) {
    say('[verbaly] all translations complete ✓');
    return;
  }
  if (!result.ok) {
    const brokenCount = result.broken.filter((entry) => entry.severity === 'error').length;
    const report =
      reporter === 'github'
        ? `[verbaly] check failed: ${result.missing.length} missing, ${result.unknown.length} unknown, ${brokenCount} broken, ${counted(result.collisions.length, 'collision')}`
        : `[verbaly] check failed\n${formatCheckResult(result, cfg.root)}`;
    fail(`${report}\n${checkNextSteps(result)}`);
  }
  // printed whether or not the gate failed too: a flag that fails the run names what it found
  if (awaiting.length > 0) {
    for (const line of awaiting) fail(line);
    fail(
      '[verbaly] check failed: translations awaiting review (run verbaly review, then --approve what holds)',
    );
  }
  process.exitCode = 1;
}

// the lists of verbaly_missing for whoever has no MCP; ok says what the exit code says
function printJson(
  cfg: ResolvedConfig,
  values: CliValues,
  catalogs: Catalogs,
  registry: MessageRegistry,
): void {
  const gating = values.drafts === true || values.outdated === true;
  const { state, problem } = gating
    ? { state: loadState(cfg), problem: undefined }
    : readState(cfg);
  const result = check(cfg, catalogs, registry, state.fingerprints);
  const unreviewed = values.drafts
    ? Object.entries(unreadDrafts(cfg, catalogs, state).waiting).map(([locale, keys]) => ({
        locale,
        keys,
      }))
    : undefined;
  const ok =
    result.ok && !unreviewed?.length && !(values.outdated === true && result.outdated.length > 0);
  console.log(
    JSON.stringify({
      ...relativeCheck(cfg.root, result),
      ok,
      ...(unreviewed && { unreviewed }),
      ...(problem && { stateProblem: problem }),
    }),
  );
  if (!ok) process.exitCode = 1;
}

// check reads the state for its warnings, and it only has to be readable when a flag gates on it
function checkState(cfg: ResolvedConfig, gating: boolean): State {
  if (gating) return loadState(cfg);
  const { state, problem } = readState(cfg);
  if (problem) warn(`[verbaly] ${problem}, so outdated translations are not reported`);
  return state;
}
