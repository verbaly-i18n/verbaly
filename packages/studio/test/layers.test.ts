import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = join(import.meta.dirname, '..', 'src');

// each folder imports only from itself and the folders before it, as in the compiler
const SERVER = ['util', 'project', 'git', 'jobs', 'server'];
const PANEL = ['ui/logic', 'ui/browser', 'ui/data', 'ui/components/parts', 'ui/components/dialogs'];
// the terminal says what the first screen says, so it reads the panel's logic and nothing above it
const LAYERS = [...SERVER, 'ui/logic', 'terminal', ...PANEL.slice(1), 'ui/components/screens'];
// what starts the server, the command and the page may import any folder
const ENTRIES = ['index.ts', 'cli.ts', 'run.ts', 'ui/main.ts', 'ui/App.svelte', 'ui/env.d.ts'];

const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .map((file) => file.replaceAll('\\', '/'))
  .filter((file) => /\.(ts|svelte)$/.test(file));
const inner = files.filter((file) => !ENTRIES.includes(file));

const layerOf = (file: string) => LAYERS.indexOf(posix.dirname(file));

// a type-only import is erased, so only what runs is a dependency here
function valueImports(file: string): string[] {
  const code = readFileSync(join(src, file), 'utf8');
  const out: string[] = [];
  for (const match of code.matchAll(/^\s*(?:import|export)\b([^;]*?)\bfrom\s+'(\.[^']+)'/gm)) {
    const clause = match[1]!.trim();
    const names = clause.startsWith('{') ? clause.slice(1, -1).split(',') : [clause];
    const typed = names.filter((name) => name.trim()).every((name) => /^\s*type /.test(name));
    if (clause.startsWith('type ') || typed) continue;
    const target = posix.normalize(posix.join(posix.dirname(file), match[2]!));
    const found = [target, `${target}.ts`].find(
      (path) => /\.\w+$/.test(path) && existsSync(join(src, path)),
    );
    out.push(found ?? `${target} (not found)`);
  }
  return out;
}

describe('the src of Studio is layered by job', () => {
  it('keeps every file in a known folder, or as one of the entries', () => {
    expect(inner.filter((file) => layerOf(file) < 0)).toEqual([]);
  });

  // Proved able to fail by importing the server into a job, and a screen into a dialog.
  it('never imports a value from a later folder', () => {
    const upward: string[] = [];
    for (const file of inner) {
      for (const target of valueImports(file)) {
        // the gate's own file, the one thing taken from another package: panel.test pins it
        if (target.startsWith('..')) continue;
        expect(target, file).not.toContain('not found');
        if (layerOf(target) > layerOf(file)) upward.push(`${file} -> ${target}`);
      }
    }
    expect(upward).toEqual([]);
  });

  it('keeps the server out of the panel, and the panel out of the server', () => {
    const side = (file: string) => file.startsWith('ui/');
    const sided = inner.filter((file) => !file.startsWith('terminal/'));
    const crossed = sided.flatMap((file) =>
      valueImports(file)
        .filter((target) => !target.startsWith('..') && side(target) !== side(file))
        .map((target) => `${file} -> ${target}`),
    );
    expect(crossed).toEqual([]);
  });
});
