import { createRequire } from 'node:module';
import { isAgent, loadConfig } from '@verbaly/compiler';
import { buildState } from './project/state';
import { startStudio } from './server/server';
import { canOpen, openBrowser } from './terminal/browser';
import {
  addressLine,
  headLine,
  openedForPersonLine,
  openedLine,
  projectLines,
  stopLine,
} from './terminal/lines';

const { version } = createRequire(import.meta.url)('../package.json') as { version: string };

// what an agent reads where no browser can open: the address has the key a person approves with
const FOR_A_PERSON =
  '[verbaly] Studio could not open a browser here, and its address is only for a person\n    fix: ask them to run `npx @verbaly/studio` in their own terminal';

export interface RunOptions {
  root?: string;
  dir?: string;
  sourceLocale?: string;
  locales?: string[];
  port?: string | number;
  // false leaves the browser alone; it only opens for somebody in front of this machine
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

  const agent = isAgent();
  const watched = agent || process.stdout.isTTY === true;
  const opens = options.open !== false && canOpen(process.env, watched, process.platform);
  if (agent && !opens) throw new Error(FOR_A_PERSON);

  const studio = await startStudio(cfg, { port, reload: load });
  // an agent would approve as the person with that key, so the key never reaches what it reads
  if (agent && !(await openBrowser(studio.openUrl))) {
    await studio.close();
    throw new Error(FOR_A_PERSON);
  }
  // counted from the start of the process, which is what the person waited
  console.log(headLine(version, Math.round(performance.now())));
  console.log(addressLine(agent ? new URL(studio.url).origin : studio.url));
  if (agent) console.log(openedForPersonLine());
  else if (opens && (await openBrowser(studio.openUrl))) console.log(openedLine());
  const lines = projectLines(await buildState(cfg));
  if (lines.length) console.log(`\n${lines.join('\n')}`);
  console.log(stopLine());
}
