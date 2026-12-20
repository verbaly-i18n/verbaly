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

// this suite may run inside one, and then every test here would start Studio for an agent
const AGENTS = /^(AI_AGENT|CLAUDECODE|CODEX_|GEMINI_CLI|COPILOT_CLI|OPENCODE)|_AGENT$/;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'verbaly-studio-run-'));
  mkdirSync(join(root, 'textos'));
  writeFileSync(join(root, 'textos', 'en.json'), JSON.stringify({ hello: 'Hello' }));
  writeFileSync(join(root, 'textos', 'es.json'), JSON.stringify({ hello: '' }));
  said = [];
  for (const name of Object.keys(process.env)) if (AGENTS.test(name)) vi.stubEnv(name, undefined);
  vi.spyOn(console, 'log').mockImplementation((line: string) => {
    said.push(stripVTControlCharacters(line));
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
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

  // The bug: the key was printed, and with it an agent approved 16 drafts as read by a person.
  it('opens the browser for an agent too, and never shows it the key', async () => {
    vi.stubEnv('CLAUDECODE', '1');
    const studio = started();
    vi.spyOn(browser, 'canOpen').mockReturnValue(true);
    const open = vi.spyOn(browser, 'openBrowser').mockResolvedValue(true);
    await runStudio({ root, dir: 'textos', port: 0 });
    const text = said.join('\n');
    expect(open).toHaveBeenCalledWith(studio().openUrl);
    expect(text).toContain(`→ http://127.0.0.1:${studio().port}\n`);
    expect(text).toContain('opened in the browser of the person you work with');
    for (const secret of [studio().token, studio().openUrl]) expect(text).not.toContain(secret);
    expect(text).toContain('⚠ es   1 missing');
    await studio().close();
  });

  it('starts nothing for an agent where no browser opens, and says who can', async () => {
    vi.stubEnv('AI_AGENT', 'some-agent');
    const start = vi.spyOn(server, 'startStudio');
    const options = { root, dir: 'textos', port: 0 };
    vi.spyOn(browser, 'canOpen').mockReturnValue(false);
    await expect(runStudio(options)).rejects.toThrow('in their own terminal');
    vi.mocked(browser.canOpen).mockReturnValue(true);
    await expect(runStudio({ ...options, open: false })).rejects.toThrow('ask them to run');
    expect(start).not.toHaveBeenCalled();
    expect(said).toEqual([]);
  });

  it('closes what it started for an agent when the browser did not open', async () => {
    vi.stubEnv('CLAUDECODE', '1');
    const studio = started();
    vi.spyOn(browser, 'canOpen').mockReturnValue(true);
    vi.spyOn(browser, 'openBrowser').mockResolvedValue(false);
    await expect(runStudio({ root, dir: 'textos', port: 0 })).rejects.toThrow('ask them to run');
    expect(studio().server.listening).toBe(false);
    expect(said).toEqual([]);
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
