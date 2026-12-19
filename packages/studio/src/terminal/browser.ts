import { spawn } from 'node:child_process';

// how long a command that opens the browser may stay without saying that it failed
const PATIENCE = 1000;

// a person at a terminal of this machine: never CI, a pipe, a coding agent or a remote shell
export function canOpen(
  env: Record<string, string | undefined>,
  terminal: boolean,
  platform: string,
): boolean {
  if (!terminal || env.CI || env.SSH_CONNECTION || env.SSH_TTY || env.BROWSER === 'none') {
    return false;
  }
  return platform !== 'linux' || Boolean(env.DISPLAY || env.WAYLAND_DISPLAY);
}

export function openCommand(url: string, platform: string): [string, string[]] {
  if (platform === 'win32') return ['rundll32', ['url.dll,FileProtocolHandler', url]];
  return [platform === 'darwin' ? 'open' : 'xdg-open', [url]];
}

// whether it opened, because the terminal says so; a machine with no browser is no failure
export function openBrowser(
  url: string,
  [command, args]: [string, string[]] = openCommand(url, process.platform),
): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { stdio: 'ignore', detached: true });
    const late = setTimeout(() => resolve(true), PATIENCE);
    const settle = (opened: boolean): void => {
      clearTimeout(late);
      resolve(opened);
    };
    child.once('error', () => settle(false));
    child.once('exit', (code) => settle(code === 0));
    child.unref();
  });
}
