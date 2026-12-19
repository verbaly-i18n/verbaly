import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ResolvedConfig } from '../../config/config';
import { installCommand } from '../../config/host';
import { csv, type CliValues } from '../args';
import { fail } from '../output';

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

// its exports name an import condition alone, so require.resolve cannot answer for it
function findStudio(root: string): string | undefined {
  for (let dir = root; ; dir = dirname(dir)) {
    const entry = join(dir, 'node_modules', STUDIO, 'dist', 'index.js');
    if (existsSync(entry)) return entry;
    if (dirname(dir) === dir) return undefined;
  }
}
