import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { paint } from '../src/cli/output';
import { runCli } from '../src/cli/run';

// a stream that says it is a terminal with 256 colors, or that it is none
function stream(isTTY: boolean): NodeJS.WriteStream {
  const out = new Writable({ write: (_chunk, _encoding, done) => done() });
  return Object.assign(out, { isTTY, getColorDepth: () => 8 }) as unknown as NodeJS.WriteStream;
}
const terminal = stream(true);

const COLORS = { red: '\u001b[31m', green: '\u001b[32m', yellow: '\u001b[33m', dim: '\u001b[2m' };

describe('color in the terminal', () => {
  beforeEach(() => {
    for (const name of ['FORCE_COLOR', 'NO_COLOR', 'NODE_DISABLE_COLORS']) {
      vi.stubEnv(name, undefined);
    }
  });
  afterEach(() => vi.unstubAllEnvs());

  it('repeats what the sign says, where a line opens or ends with one', () => {
    expect(paint('  ✗ keys: 2 keys with no text', terminal)).toBe(
      `  ${COLORS.red}✗\u001b[39m keys: 2 keys with no text`,
    );
    expect(paint('  ⚠ types: not generated', terminal)).toContain(`${COLORS.yellow}⚠`);
    expect(paint('[verbaly] nothing to wrap ✓', terminal)).toContain(`${COLORS.green}✓`);
  });

  it('says a failure in red and leaves its list to be read', () => {
    const [head, item] = paint('[verbaly] check failed\n  [es] a: "Hi"', terminal, true).split(
      '\n',
    );
    expect(head).toContain(`${COLORS.red}check failed`);
    expect(item).toBe(`  [es] a: ${COLORS.dim}"Hi"\u001b[22m`);
  });

  it('never changes a character: without color it is the text as it was', () => {
    const text =
      '[verbaly] check failed\n  [es] a.b: "Say ✓ twice ✗"\n  ✓ config: found\n      fix: run `x`\n';
    expect(paint(text, terminal, true)).not.toBe(text);
    expect(stripVTControlCharacters(paint(text, terminal, true))).toBe(text);
    // a sign inside somebody's own text is theirs
    expect(paint('  es: "done ✓ now"', terminal)).toBe('  es: "done ✓ now"');
  });

  it('writes none into a pipe or a file, nor where NO_COLOR asks for none', () => {
    const line = '  ✗ keys: 2 keys with no text';
    expect(paint(line, stream(false))).toBe(line);
    vi.stubEnv('NO_COLOR', '1');
    const asked = Object.assign(stream(true), {
      getColorDepth: (env = process.env) => (env.NO_COLOR ? 1 : 8),
    }) as unknown as NodeJS.WriteStream;
    expect(paint(line, asked)).toBe(line);
  });
});

describe('verbaly studio', () => {
  let root: string;
  let error: string[];

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'verbaly-studio-command-'));
    mkdirSync(join(root, 'locales'));
    writeFileSync(join(root, 'locales', 'en.json'), '{}');
    writeFileSync(join(root, 'package.json'), '{ "packageManager": "pnpm@12.0.0" }');
    error = [];
    vi.spyOn(console, 'error').mockImplementation((line: string) => void error.push(line));
  });
  afterEach(() => {
    process.exitCode = undefined;
    vi.restoreAllMocks();
    delete (globalThis as { studioRan?: unknown }).studioRan;
    rmSync(root, { recursive: true, force: true });
  });

  function install(code: string): void {
    const dist = join(root, 'node_modules', '@verbaly', 'studio', 'dist');
    mkdirSync(dist, { recursive: true });
    writeFileSync(
      join(root, 'node_modules', '@verbaly', 'studio', 'package.json'),
      '{"type":"module"}',
    );
    writeFileSync(join(dist, 'index.js'), code);
  }

  it('starts the Studio of the project with what the person asked', async () => {
    install('export async function runStudio(options) { globalThis.studioRan = options; }');
    await runCli(['studio', '--root', root, '--port', '4800', '--no-open', '--dir', 'locales']);
    expect((globalThis as { studioRan?: unknown }).studioRan).toMatchObject({
      root,
      dir: 'locales',
      port: '4800',
      open: false,
    });
    expect(process.exitCode).toBeUndefined();
  });

  it('opens the browser unless it is told not to', async () => {
    install('export async function runStudio(options) { globalThis.studioRan = options; }');
    await runCli(['studio', '--root', root]);
    expect((globalThis as { studioRan?: unknown }).studioRan).toMatchObject({ open: true });
  });

  it('says how to get it where the project has none, with its own package manager', async () => {
    await runCli(['studio', '--root', root]);
    expect(error.join('\n')).toContain('fix: pnpm add -D @verbaly/studio');
    expect(error.join('\n')).toContain('npx @verbaly/studio');
    expect(process.exitCode).toBe(1);
  });

  it('asks for a newer one when the installed Studio has no start to call', async () => {
    install('export const startStudio = 1;');
    await runCli(['studio', '--root', root]);
    expect(error.join('\n')).toContain('is older than the verbaly command');
    expect(process.exitCode).toBe(1);
  });
});
