import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ResolvedConfig } from '../../config/config';
import { installCommand, ownVersion } from '../../config/host';
import { isAgent } from '../../util/agent';
import { csv, type CliValues } from '../args';
import { fail, say } from '../output';

const STUDIO = '@verbaly/studio';

// what this command needs of that package, which depends on this one and not the other way round
interface StudioPackage {
  runStudio?(options: {
    root: string;
    dir?: string;
    sourceLocale?: string;
    locales?: string[];
    port?: string;
    open: boolean;
    json?: boolean;
  }): Promise<void>;
}

// a package of its own, so a project that only extracts never downloads a panel
export async function studioCommand(cfg: ResolvedConfig, values: CliValues): Promise<void> {
  const entry = findStudio(cfg.root);
  if (!entry) {
    if (canAsk() && (await borrowStudio(cfg, values))) return;
    fail(`[verbaly] this project does not have ${STUDIO}, which is a package of its own`);
    fail(`    fix: ${installCommand(cfg.root, [STUDIO], true)}`);
    fail(`    or run it once, with nothing installed: npx ${STUDIO}`);
    process.exitCode = 1;
    return;
  }
  const { runStudio } = (await import(pathToFileURL(entry).href)) as StudioPackage;
  if (!runStudio) {
    fail(`[verbaly] this ${STUDIO} is older than the verbaly command`);
    fail(`    fix: ${installCommand(cfg.root, [`${STUDIO}@latest`], true)}`);
    process.exitCode = 1;
    return;
  }
  const { dir, source, locales, port, json } = values;
  await runStudio({
    root: cfg.root,
    dir,
    sourceLocale: source,
    locales: csv(locales),
    port,
    open: !values['no-open'],
    json,
  });
}

// somebody is there to say yes to a download: never CI, a pipe or a coding agent
function canAsk(): boolean {
  const { stdin, stdout, env } = process;
  return stdin.isTTY === true && stdout.isTTY === true && !env.CI && !isAgent(env);
}

// its runner with no shell in between, so a path with a space or a quote arrives as it is
export function npxCommand(platform: string, execPath: string): [string, string[]] | undefined {
  if (platform !== 'win32') return ['npx', []];
  // a .cmd there, which only a shell can start: the script it calls sits next to node
  const script = join(dirname(execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js');
  return existsSync(script) ? [execPath, [script]] : undefined;
}

// this same version of it, downloaded only after a yes, and the project stays as it was
function borrowStudio(cfg: ResolvedConfig, values: CliValues): Promise<boolean> {
  const npx = npxCommand(process.platform, process.execPath);
  if (!npx) return Promise.resolve(false);
  const { dir, source, locales, port, json } = values;
  const named = Object.entries({ root: cfg.root, dir, source, locales, port });
  const flags = named.flatMap(([name, value]) => (value === undefined ? [] : [`--${name}`, value]));
  if (values['no-open']) flags.push('--no-open');
  if (json) flags.push('--json');
  say(
    `[verbaly] this project does not have ${STUDIO}, so \`npx ${STUDIO}\` runs, and your project stays as it is`,
  );
  return new Promise((resolve) => {
    const [command, before] = npx;
    const child = spawn(command, [...before, `${STUDIO}@${ownVersion()}`, ...flags], {
      cwd: cfg.root,
      stdio: 'inherit',
    });
    child.once('error', () => resolve(false));
    child.once('exit', (code) => {
      // it said why itself, also when the person answered no
      if (code) process.exitCode = code;
      resolve(true);
    });
  });
}

// its exports name an import condition alone, so require.resolve cannot answer for it
function findStudio(root: string): string | undefined {
  for (let dir = root; ; dir = dirname(dir)) {
    const entry = join(dir, 'node_modules', STUDIO, 'dist', 'index.js');
    if (existsSync(entry)) return entry;
    if (dirname(dir) === dir) return undefined;
  }
}
