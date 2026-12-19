import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runStudio } from '../src/run';
import * as server from '../src/server/server';
import * as browser from '../src/terminal/browser';

let root: string;
let said: string[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'verbaly-studio-run-'));
  mkdirSync(join(root, 'textos'));
  writeFileSync(join(root, 'textos', 'en.json'), JSON.stringify({ hello: 'Hello' }));
  writeFileSync(join(root, 'textos', 'es.json'), JSON.stringify({ hello: '' }));
  said = [];
  vi.spyOn(console, 'log').mockImplementation((line: string) => {
    said.push(stripVTControlCharacters(line));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

// the server it starts, so a test can close it
function started() {
  const start = server.startStudio;
  let running: server.StudioServer | undefined;
  vi.spyOn(server, 'startStudio').mockImplementation(async (...args) => {
    running = await start(...args);
    return running;
  });
  return () => running!;
}

describe('runStudio', () => {
  it('prints the address and what each language needs, reading the folder it was told', async () => {
    const studio = started();
    await runStudio({ root, dir: 'textos', port: '0', open: false });
    const text = said.join('\n');
    expect(text).toMatch(/Verbaly Studio +\d+\.\d+\.\d+\S* +ready in \d+ ms/);
    expect(text).toContain(`→ ${studio().url}`);
    expect(text).toContain('⚠ es   1 missing');
    expect(text).toContain('Ctrl+C to stop');
    await studio().close();
  });

  it('opens the browser with an address that has no key in it, and says it did', async () => {
    const studio = started();
    vi.spyOn(browser, 'canOpen').mockReturnValue(true);
    const open = vi.spyOn(browser, 'openBrowser').mockResolvedValue(true);
    await runStudio({ root, dir: 'textos', port: 0 });
    expect(open).toHaveBeenCalledWith(studio().openUrl);
    expect(studio().openUrl).not.toContain(studio().token);
    expect(said.join('\n')).toContain('opened in your browser');
    await studio().close();
  });

  it('never says it opened when it did not, and leaves the browser alone when asked', async () => {
    const studio = started();
    vi.spyOn(browser, 'canOpen').mockReturnValue(true);
    const open = vi.spyOn(browser, 'openBrowser').mockResolvedValue(false);
    await runStudio({ root, dir: 'textos', port: 0 });
    expect(said.join('\n')).not.toContain('opened in your browser');
    await studio().close();
    open.mockClear();
    await runStudio({ root, dir: 'textos', port: 0, open: false });
    expect(open).not.toHaveBeenCalled();
    await studio().close();
  });

  it('prints the state alone with json, and starts nothing', async () => {
    const start = vi.spyOn(server, 'startStudio');
    await runStudio({ root, dir: 'textos', json: true });
    expect(start).not.toHaveBeenCalled();
    expect(said).toHaveLength(1);
    expect(JSON.parse(said[0]!)).toMatchObject({ sourceLocale: 'en', locales: ['en', 'es'] });
  });

  it('refuses a port that is not a number before it reads anything', async () => {
    await expect(runStudio({ root, port: 'abc' })).rejects.toThrow('--port needs a number');
  });
});
