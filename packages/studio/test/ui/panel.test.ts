import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const ui = join(import.meta.dirname, '..', '..', 'src', 'ui');
const manifest = JSON.parse(
  readFileSync(join(import.meta.dirname, '..', '..', 'package.json'), 'utf8'),
);

// main.ts boots the bundle, so it is the shell around everything else
const BOOT = new Set(['main.ts', 'index.html', 'env.d.ts', 'logo.svg']);
const files = readdirSync(ui, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile())
  .map((entry) => relative(ui, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
const shipped = files.filter((file) => /\.(ts|svelte)$/.test(file) && !BOOT.has(file));

const IMPORT = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;

function imports(file: string): string[] {
  const source = readFileSync(join(ui, file), 'utf8');
  return [...source.matchAll(IMPORT)].map((match) => match[1]!);
}

describe('the panel is a browser bundle, which is a property of what it imports', () => {
  // Proved able to fail by importing node:fs into model.ts: vite would ship it to a browser.
  it('reaches for nothing but svelte, verbaly and its own files', () => {
    const outside = new Map<string, string[]>();
    for (const file of shipped) {
      const strays = imports(file).filter(
        (from) => !from.startsWith('.') && from !== 'svelte' && from !== 'verbaly',
      );
      if (strays.length) outside.set(file, strays);
    }
    expect(Object.fromEntries(outside)).toEqual({});
  });

  // the one file of another package it takes is the gate's, which has to stay free of Node too
  it('takes the check of the gate and nothing else from the compiler', () => {
    // a type is erased: the panel reads the server's answers by theirs
    const outside = shipped.flatMap((file) => {
      const source = readFileSync(join(ui, file), 'utf8').replace(/^\s*import type [^;]+;/gm, '');
      return [...source.matchAll(IMPORT)]
        .map((match) => match[1]!)
        .filter((from) => from.startsWith('.'))
        .map((from) => relative(ui, join(ui, dirname(file), from)).replaceAll('\\', '/'))
        .filter((target) => target.startsWith('..'));
    });
    expect(outside).toEqual(['../../../compiler/src/gate/validate']);
    const gate = join(ui, '../../../compiler/src');
    for (const file of ['gate/validate.ts', 'util/text.ts']) {
      expect(readFileSync(join(gate, file), 'utf8')).not.toMatch(/from '(?:node:|@babel)/);
    }
  });

  // Proved able to fail by importing '../main' into App.svelte: the store arrives as a prop.
  it('never reaches the boot module, because its state and its api are handed to it', () => {
    for (const file of shipped) {
      for (const from of imports(file)) {
        expect(`${file} -> ${from}`).not.toMatch(/\.\/main/);
      }
    }
  });

  // Proved able to fail by calling fetch from App.svelte: the api prop would be decoration.
  it('calls the network from one file, so a test can hand it a different one', () => {
    const callers = shipped.filter((file) =>
      /\bfetch\s*\(/.test(readFileSync(join(ui, file), 'utf8')),
    );
    expect(callers).toEqual(['data/wire.ts']);
  });
});

describe('the module keeps its shape, so a new file has one obvious home', () => {
  // Proved able to fail by leaving a .svelte next to the logic: the filter finds it.
  it('keeps every component in components/, by what it is, and every stylesheet in css/', () => {
    const components = files.filter((file) => file.endsWith('.svelte') && file !== 'App.svelte');
    const home = /^components\/(?:screens|dialogs|parts)\/\w+\.svelte$/;
    expect(components.filter((file) => !home.test(file))).toEqual([]);
    expect(files.filter((file) => file.endsWith('.css') && !file.startsWith('css/'))).toEqual([]);
  });

  it('leaves the root of ui for what starts the page', () => {
    const root = files.filter((file) => !file.includes('/'));
    expect(root.sort()).toEqual(['App.svelte', ...BOOT].sort());
  });
});

describe('what the package says it exports', () => {
  // 0.56.0 published the panel as source for one consumer, our own demo, and 0.57.0 took it back.
  it('is one entry, because Studio is a command and not a component library', () => {
    expect(Object.keys(manifest.exports)).toEqual(['.']);
    expect(Object.keys(manifest.bin)).toEqual(['verbaly-studio']);
  });

  // Proved able to fail by re-adding svelte: a peer is a question the reader has to answer.
  it('asks the reader to install nothing, so the command is the whole contract', () => {
    expect(manifest.peerDependencies).toBeUndefined();
    expect(manifest.peerDependenciesMeta).toBeUndefined();
    expect(Object.keys(manifest.dependencies)).toEqual(['@verbaly/compiler']);
  });

  // the served panel is built, so nothing under src/ui can be named by an export path
  it('ships dist only, with the panel already compiled into it', () => {
    expect(manifest.files).toEqual(['dist', 'LICENSE']);
    const targets = JSON.stringify(manifest.exports);
    expect(targets).not.toMatch(/\.svelte|\/panel\//);
  });
});
