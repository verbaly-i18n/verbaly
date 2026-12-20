import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import manifest from '../package.json' with { type: 'json' };
import { npxCommand } from '../src/cli/commands/studio';
import { runCli } from '../src/cli/run';
import { ownVersion } from '../src/config/host';
import { isAgent } from '../src/util/agent';

vi.mock('node:child_process', async (original) => ({
  ...(await original<typeof import('node:child_process')>()),
  spawn: vi.fn(),
}));

const AGENTS = /^(AI_AGENT|CLAUDECODE|CODEX_|GEMINI_CLI|COPILOT_CLI|OPENCODE)|_AGENT$/;
const STREAMS = [process.stdin, process.stdout] as const;
const were = STREAMS.map((stream) => stream.isTTY);

let root: string;
let error: string[];

// the child npx would be: it ends the way the test says
function npx(end: { code: number } | { error: Error }): void {
  vi.mocked(spawn).mockImplementation((() => {
    const child = new EventEmitter();
    queueMicrotask(() =>
      'code' in end ? child.emit('exit', end.code) : child.emit('error', end.error),
    );
    return child;
  }) as never);
}
const asked = () => vi.mocked(spawn).mock.calls[0]! as unknown as [string, string[], object];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'verbaly borrow studio '));
  mkdirSync(join(root, 'textos'));
  writeFileSync(join(root, 'textos', 'en.json'), '{}');
  writeFileSync(join(root, 'textos', 'es.json'), '{}');
  writeFileSync(join(root, 'package.json'), '{ "packageManager": "pnpm@12.0.0" }');
  error = [];
  vi.spyOn(console, 'error').mockImplementation((line: string) => void error.push(line));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  for (const name of Object.keys(process.env)) if (AGENTS.test(name)) vi.stubEnv(name, undefined);
  vi.stubEnv('CI', undefined);
  for (const stream of STREAMS) stream.isTTY = true;
});
afterEach(() => {
  STREAMS.forEach((stream, at) => (stream.isTTY = were[at]!));
  process.exitCode = undefined;
  vi.mocked(spawn).mockReset();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  rmSync(root, { recursive: true, force: true });
});

describe('verbaly studio in a project without the package', () => {
  it('runs this very version through npx, with every flag and no shell', async () => {
    npx({ code: 0 });
    const flags = ['--dir', 'textos', '--locales', 'es', '--port', '4800', '--no-open'];
    await runCli(['studio', '--root', root, ...flags]);
    const [, args, options] = asked();
    const from = args.indexOf(`@verbaly/studio@${manifest.version}`);
    expect(args.slice(from + 1)).toEqual(['--root', root, ...flags]);
    expect(options).toEqual({ cwd: root, stdio: 'inherit' });
    // npx asks before it downloads: nothing here answers for the person
    expect(args).not.toContain('--yes');
    expect(error).toEqual([]);
    expect(process.exitCode).toBeUndefined();
  });

  it('ends as npx ended, which is how a no to the download arrives', async () => {
    npx({ code: 1 });
    await runCli(['studio', '--root', root, '--dir', 'textos']);
    expect(process.exitCode).toBe(1);
    expect(error).toEqual([]);
  });

  it('says how to install it where there is no npx', async () => {
    npx({ error: new Error('ENOENT') });
    await runCli(['studio', '--root', root, '--dir', 'textos']);
    expect(error.join('\n')).toContain('fix: pnpm add -D @verbaly/studio');
    expect(process.exitCode).toBe(1);
  });

  // npx downloads without asking when nobody can answer, so it never starts there
  it.each([
    ['a pipe', () => void (process.stdout.isTTY = false)],
    ['CI', () => void vi.stubEnv('CI', 'true')],
    ['a coding agent', () => void vi.stubEnv('CLAUDECODE', '1')],
  ])('downloads nothing in %s', async (_, enter) => {
    enter();
    await runCli(['studio', '--root', root, '--dir', 'textos']);
    expect(spawn).not.toHaveBeenCalled();
    expect(error.join('\n')).toContain('npx @verbaly/studio');
    expect(process.exitCode).toBe(1);
  });

  it('starts the script of npx on Windows, where the command needs a shell', () => {
    expect(npxCommand('linux', '/usr/bin/node')).toEqual(['npx', []]);
    expect(npxCommand('win32', join(root, 'node.exe'))).toBeUndefined();
    const bin = join(root, 'node_modules', 'npm', 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'npx-cli.js'), '');
    const node = join(root, 'node.exe');
    expect(npxCommand('win32', node)).toEqual([node, [join(bin, 'npx-cli.js')]]);
  });

  it('knows its own version', () => {
    expect(ownVersion()).toBe(manifest.version);
  });
});

describe('who runs the command', () => {
  it('is an agent when one says so, and a person in every other terminal', () => {
    for (const name of ['AI_AGENT', 'CLAUDECODE', 'CURSOR_AGENT', 'GEMINI_CLI', 'CODEX_CI']) {
      expect(isAgent({ [name]: '1' }), name).toBe(true);
    }
    // both are in the terminals a person opens inside Cursor and Replit
    expect(isAgent({ CURSOR_TRACE_ID: 'x', REPL_ID: 'y' })).toBe(false);
    expect(isAgent({})).toBe(false);
  });
});
