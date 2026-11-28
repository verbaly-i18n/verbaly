import { chmodSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';

// a file another program holds open for a moment; elsewhere EPERM and EACCES mean no permission
const BUSY = new Set(process.platform === 'win32' ? ['EPERM', 'EBUSY', 'EACCES'] : ['EBUSY']);
const TRIES = 5;

// the whole file or none of it: a process reading it meanwhile sees the old text or the new one
export function writeAtomic(path: string, text: string): void {
  // a catalog that is a link stays one: the file it points to is the one replaced
  const target = realTarget(path);
  // a dotfile ending in .tmp, in the same folder: no catalog watcher takes it for a catalog
  const unique = `${process.pid}.${Math.random().toString(36).slice(2, 10)}`;
  const temp = join(dirname(target), `.${basename(target)}.${unique}.tmp`);
  try {
    writeFileSync(temp, text);
    keepMode(target, temp);
    replace(temp, target);
  } catch (error) {
    rmSync(temp, { force: true });
    throw new Error(`[verbaly] could not save ${path}: ${(error as Error).message}`, {
      cause: error,
    });
  }
}

// the new file takes the old one's permissions, as a write in place kept them
function keepMode(target: string, temp: string): void {
  let mode: number;
  try {
    mode = statSync(target).mode;
  } catch {
    return;
  }
  chmodSync(temp, mode & 0o7777);
}

function realTarget(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function replace(from: string, to: string): void {
  for (let attempt = 1; ; attempt++) {
    try {
      renameSync(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? '';
      if (!BUSY.has(code)) throw error;
      if (attempt === TRIES) {
        throw new Error(`it is read-only or another program keeps it open (${code}).`, {
          cause: error,
        });
      }
      pause(attempt * 20);
    }
  }
}

function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
