import { describe, expect, it } from 'vitest';
import { canOpen, openBrowser, openCommand } from '../../src/terminal/browser';

describe('when Studio opens the browser itself', () => {
  it('does for a person at a terminal of this machine', () => {
    expect(canOpen({}, true, 'win32')).toBe(true);
    expect(canOpen({}, true, 'darwin')).toBe(true);
    expect(canOpen({ DISPLAY: ':0' }, true, 'linux')).toBe(true);
    expect(canOpen({ WAYLAND_DISPLAY: 'wayland-0' }, true, 'linux')).toBe(true);
  });

  it.each([
    ['a pipe or a coding agent', {}, false, 'darwin'],
    ['CI', { CI: 'true' }, true, 'darwin'],
    ['a remote shell', { SSH_CONNECTION: '10.0.0.1 22' }, true, 'darwin'],
    ['a remote shell with a terminal', { SSH_TTY: '/dev/pts/0' }, true, 'darwin'],
    ['somebody who asked for none', { BROWSER: 'none' }, true, 'darwin'],
    ['Linux with no screen', {}, true, 'linux'],
  ] as const)('never does in %s', (_, env, terminal, platform) => {
    expect(canOpen(env, terminal, platform)).toBe(false);
  });

  it('hands the address over whole, with no shell in between', () => {
    const url = 'http://127.0.0.1:4747/open/a-b_c';
    expect(openCommand(url, 'win32')).toEqual(['rundll32', ['url.dll,FileProtocolHandler', url]]);
    expect(openCommand(url, 'darwin')).toEqual(['open', [url]]);
    expect(openCommand(url, 'linux')).toEqual(['xdg-open', [url]]);
  });

  it('knows whether it opened: a command that fails, one that is not there, one that stays', async () => {
    const node = (code: string): [string, string[]] => [process.execPath, ['-e', code]];
    expect(await openBrowser('', node(''))).toBe(true);
    expect(await openBrowser('', node('process.exit(3)'))).toBe(false);
    expect(await openBrowser('', ['no-such-browser-verbaly', []])).toBe(false);
    // xdg-open can stay for as long as the browser it started
    expect(await openBrowser('', node('setTimeout(() => {}, 4000)'))).toBe(true);
  });
});
