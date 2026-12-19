#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { formatCliError } from '@verbaly/compiler';
import { runStudio } from './run';

const HELP = `Verbaly Studio · review your translations in the browser

Usage:
  verbaly studio           in a project that has @verbaly/studio
  npx @verbaly/studio      in any project

Options:
  --root <path>   project root (default: cwd)
  --port <n>      start on another port than 4747 (a busy one climbs to the next free one)
  --no-open       do not open the browser
  --json          print the whole state and exit, with no server
`;

try {
  const { values } = parseArgs({
    options: {
      root: { type: 'string' },
      port: { type: 'string' },
      'no-open': { type: 'boolean' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const { root, port, json } = values;
  if (values.help) console.log(HELP);
  else await runStudio({ root, port, json, open: !values['no-open'] });
} catch (error) {
  console.error(formatCliError(error));
  process.exitCode = 1;
}
