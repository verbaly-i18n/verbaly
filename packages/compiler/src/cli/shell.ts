import { spawn } from 'node:child_process';
import { say } from './output';

// the project's own package manager, which on Windows is a .cmd that only a shell starts
export function runInProject(command: string, root = process.cwd()): Promise<boolean> {
  say(`[verbaly] ${command}`);
  return new Promise((resolve) => {
    const child = spawn(command, { cwd: root, stdio: 'inherit', shell: true });
    child.once('error', () => resolve(false));
    child.once('exit', (code) => resolve(code === 0));
  });
}
