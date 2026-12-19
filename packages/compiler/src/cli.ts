#!/usr/bin/env node
import { fail } from './cli/output';
import { formatCliError, runCli } from './cli/run';

runCli().catch((error: unknown) => {
  fail(formatCliError(error));
  process.exitCode = 1;
});
