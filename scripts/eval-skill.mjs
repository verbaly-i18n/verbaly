// pnpm eval:skill [claude plugin eval options]: the skill's cases, run on the account Claude is on
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..');
const work = mkdtempSync(join(tmpdir(), 'verbaly-eval-'));
const plugin = join(work, 'verbaly');

// the cases stay out of skills/verbaly, the folder an install copies to every user
cpSync(join(repo, 'skills', 'verbaly'), plugin, { recursive: true });
cpSync(join(repo, 'evals', 'skill'), join(plugin, 'evals'), { recursive: true });

// Write and Edit, no shell: Windows has no sandbox to confine one, so a run would refuse it
const defaults = [
  '--trust-plugin',
  '--scaffold',
  '--no-publish',
  '--model',
  'sonnet',
  '--max-cost-usd',
  '10',
  '--allow-tools',
  'Write',
  'Edit',
];
const args = ['plugin', 'eval', plugin, ...defaults, ...process.argv.slice(2)];
// no shell: an option such as --allow-tools "Bash(npm test *)" reaches claude as written
const run = spawnSync('claude', args, { stdio: 'inherit' });
try {
  if (run.error)
    console.error(`could not start claude (${run.error.message}): is Claude Code installed?`);
  const results = join(plugin, 'evals', 'results');
  if (existsSync(results)) {
    cpSync(results, join(repo, 'evals', 'results'), { recursive: true });
    console.log(`results kept in ${join(repo, 'evals', 'results')}`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
process.exit(run.status ?? 1);
