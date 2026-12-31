import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { packageManager } from '../../config/host';
import { formatUpgrade, upgrade } from '../../project/upgrade';
import type { CliValues } from '../args';
import { fail, say, warn } from '../output';
import { runInProject } from '../shell';

export async function upgradeCommand(values: CliValues): Promise<void> {
  const root = values.root ?? process.cwd();
  const result = await upgrade({
    root,
    dryRun: values['dry-run'],
    run: (command) => runInProject(command, root),
  });
  if (result.left.length > 0) {
    warn(`  left alone, since they do not come from a registry: ${result.left.join(', ')}`);
  }
  if (!result.command) {
    if (result.left.length > 0) return;
    fail(
      '[verbaly] package.json asks for no Verbaly package\n    fix: run `npx @verbaly/compiler init` to set the project up',
    );
    process.exitCode = 1;
    return;
  }
  if (!result.ran) {
    say(`[verbaly] would run: ${result.command}`);
    return;
  }
  const manager = packageManager(root);
  if (!result.ok) {
    fail(`[verbaly] ${manager} did not finish, and it says why above: fix that and run this again`);
    process.exitCode = 1;
    return;
  }
  const moved = formatUpgrade(result);
  if (moved.length === 0) {
    // a manager can hold a release back for a day or more, and that is the project's own rule
    say(`[verbaly] already at the newest version ${manager} gives this project ✓`);
    return;
  }
  say(`[verbaly] upgraded ✓\n${moved.map((line) => `  ${line}`).join('\n')}`);
  say('  what changed: https://verbaly.dev/changelog');
  // the version just installed answers, not this one: its doctor knows what it needs
  const cli = join(root, 'node_modules', '@verbaly', 'compiler', 'dist', 'cli.js');
  if (!existsSync(cli)) return say('  next: run npx verbaly doctor');
  spawnSync(process.execPath, [cli, 'doctor'], { cwd: root, stdio: 'inherit' });
}
