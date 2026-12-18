import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const pkg = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as {
  name: string;
  exports: Record<string, unknown>;
};

function pathsOf(entry: unknown): string[] {
  if (typeof entry === 'string') return [entry];
  return Object.values(entry as Record<string, unknown>).flatMap(pathsOf);
}

describe('the files @verbaly/next ships', () => {
  // as Next 15.0 writes it: a match is compiled to CommonJS, and the project module never resolves
  const NEXT_OWN =
    /(next[\\/]dist[\\/]shared[\\/]lib)|(next[\\/]dist[\\/]client)|(next[\\/]dist[\\/]pages)/;

  it('have no path that Next 15.0 takes for one of its own', () => {
    const paths = pathsOf(pkg.exports).map((path) => join('node_modules', pkg.name, path));
    expect(paths.length).toBeGreaterThan(6);
    expect(paths.filter((path) => NEXT_OWN.test(path))).toEqual([]);
  });
});
