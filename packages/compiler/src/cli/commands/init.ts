import { init } from '../../project/init';
import { csv, type CliValues } from '../args';
import { say, warn } from '../output';
import { runInProject } from '../shell';

export async function initCommand(values: CliValues): Promise<void> {
  const result = await init({
    root: values.root,
    dir: values.dir,
    sourceLocale: values.source,
    locales: csv(values.locales),
    install: values['no-install'] ? undefined : (command) => runInProject(command, values.root),
  });
  if (result.created.length) say(`[verbaly] created: ${result.created.join(', ')}`);
  if (result.skipped.length) say(`  kept (already there): ${result.skipped.join(', ')}`);
  for (const { from, to } of result.renamed) {
    say(`  wrote ${to} for ${from}, since a locale tag takes a hyphen`);
  }
  for (const locale of result.refused) {
    warn(`  left out "${locale}": it is not a locale tag, use one like es or pt-BR`);
  }
  if (result.found) say(`  catalogs: ${result.found}, kept where they already are`);
  if (result.host) say(`  detected: ${result.host}`);
  if (result.installed.length) say(`  installed: ${result.installed.join(', ')}`);
  if (result.connected.length) say(`  connected: ${result.connected.join(', ')}`);
  if (result.agents.length) {
    say(`  coding agents: added a Verbaly section to ${result.agents.join(' and ')}`);
  }
  say(['  next steps:', ...result.next.map((step, i) => `    ${i + 1}. ${step}`)].join('\n'));
}
