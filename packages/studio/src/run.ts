import { createRequire } from 'node:module';
import { loadConfig } from '@verbaly/compiler';
import { buildState } from './project/state';
import { startStudio } from './server/server';
import { canOpen, openBrowser } from './terminal/browser';
import { addressLine, headLine, openedLine, projectLines, stopLine } from './terminal/lines';

const { version } = createRequire(import.meta.url)('../package.json') as { version: string };

export interface RunOptions {
  root?: string;
  dir?: string;
  sourceLocale?: string;
  locales?: string[];
  port?: string | number;
  // false leaves the browser alone; it only opens for a person at a terminal of this machine
  open?: boolean;
  // the state the panel reads, on stdout, and no server
  json?: boolean;
}

// what `verbaly studio` and the package's own command run: one start, said one way
export async function runStudio(options: RunOptions = {}): Promise<void> {
  const port = options.port === undefined ? undefined : Number(options.port);
  if (port !== undefined && !Number.isInteger(port)) {
    throw new Error(`[verbaly] --port needs a number, got "${options.port}"`);
  }
  const root = options.root ?? process.cwd();
  const { dir, sourceLocale, locales } = options;
  const load = () => loadConfig(root, { dir, sourceLocale, locales });
  const cfg = await load();

  if (options.json) {
    console.log(JSON.stringify(await buildState(cfg), null, 2));
    return;
  }

  const studio = await startStudio(cfg, { port, reload: load });
  // counted from the start of the process, which is what the person waited
  console.log(headLine(version, Math.round(performance.now())));
  console.log(addressLine(studio.url));
  const wanted = options.open !== false;
  if (wanted && canOpen(process.env, process.stdout.isTTY === true, process.platform)) {
    if (await openBrowser(studio.openUrl)) console.log(openedLine());
  }
  const lines = projectLines(await buildState(cfg));
  if (lines.length) console.log(`\n${lines.join('\n')}`);
  console.log(stopLine());
}
