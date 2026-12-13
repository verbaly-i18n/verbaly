import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  loadState,
  recordTranslations,
  resolveConfig,
  type ResolvedConfig,
} from '@verbaly/compiler';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { approve, keepOutdated, putBack, writeMessage } from '../../src/project/write';
import { HttpError } from '../../src/util/errors';

let root: string;
let cfg: ResolvedConfig;

const at = (...path: string[]) => join(root, ...path);
const put = (locale: string, catalog: Record<string, string>) =>
  writeFileSync(at('locales', `${locale}.json`), JSON.stringify(catalog, null, 2) + '\n');
const read = (locale: string) =>
  JSON.parse(readFileSync(at('locales', `${locale}.json`), 'utf8')) as Record<string, string>;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'verbaly-studio-writers-'));
  mkdirSync(at('locales'));
  put('en', { hello: 'Hello {name}', bye: 'Bye' });
  put('es', { hello: 'Hola {name}', bye: 'Adiós' });
  cfg = resolveConfig({ root, locales: ['en', 'es'], include: [] });
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('two writers on one text', () => {
  // The bug this replaces: the agent's text was lost and the panel said "Saved in es.json".
  it('refuses a save over a text the panel never showed, and hands that text back', async () => {
    put('es', { hello: 'Buenas {name}', bye: 'Adiós' });
    const save = writeMessage(cfg, 'es', 'hello', 'Hola, {name}', 'Hola {name}');
    await expect(save).rejects.toMatchObject({ status: 409, more: { now: 'Buenas {name}' } });
    expect(read('es').hello).toBe('Buenas {name}');
  });

  it('saves when the text on disk is the one that was read, or when nobody says which', async () => {
    await writeMessage(cfg, 'es', 'hello', 'Hola, {name}', 'Hola {name}');
    expect(read('es').hello).toBe('Hola, {name}');
    await writeMessage(cfg, 'es', 'hello', 'Ey {name}');
    expect(read('es').hello).toBe('Ey {name}');
  });

  it('reads a key the catalog does not have as an empty text', async () => {
    put('es', { bye: 'Adiós' });
    await writeMessage(cfg, 'es', 'hello', 'Hola {name}', '');
    expect(read('es').hello).toBe('Hola {name}');
  });

  // Proved able to fail by clearing every key asked for: a text nobody read would count as read.
  it('never calls good a text that changed after it was read', () => {
    const entries = [
      { key: 'hello', text: 'Hola {name}' },
      { key: 'bye', text: 'Adiós' },
    ];
    recordTranslations(cfg, { hello: 'Hello {name}', bye: 'Bye' }, [
      { locale: 'es', entries, draft: true },
    ]);
    put('es', { hello: 'Buenas {name}', bye: 'Adiós' });
    const texts = { hello: 'Hola {name}', bye: 'Adiós' };
    expect(approve(cfg, 'es', ['hello', 'bye'], texts).keys).toEqual(['bye']);
    expect(loadState(cfg).drafts.es).toEqual(['hello']);
  });

  it('holds keeping to the same rule', async () => {
    recordTranslations(cfg, { bye: 'So long' }, [
      { locale: 'es', entries: [{ key: 'bye', text: 'Adiós' }], draft: false },
    ]);
    expect((await keepOutdated(cfg, 'es', ['bye'], { bye: 'Chao' })).keys).toEqual([]);
    expect((await keepOutdated(cfg, 'es', ['bye'], { bye: 'Adiós' })).keys).toEqual(['bye']);
  });
});

describe('undoing a save', () => {
  it('puts back the text, who wrote it and the source it was written for', async () => {
    recordTranslations(cfg, { hello: 'Hi {name}' }, [
      { locale: 'es', entries: [{ key: 'hello', text: 'Hola {name}' }], draft: true },
    ]);
    const before = loadState(cfg);
    const saved = await writeMessage(cfg, 'es', 'hello', 'Ey {name}', 'Hola {name}');
    expect(loadState(cfg).drafts.es).toBeUndefined();

    putBack(cfg, 'es', 'hello', saved.undo, 'Ey {name}');
    expect(read('es').hello).toBe('Hola {name}');
    expect(loadState(cfg)).toEqual(before);
  });

  it('asks too when somebody wrote after the save', async () => {
    const saved = await writeMessage(cfg, 'es', 'bye', 'Chao', 'Adiós');
    put('es', { hello: 'Hola {name}', bye: 'Hasta luego' });
    expect(() => putBack(cfg, 'es', 'bye', saved.undo, 'Chao')).toThrow(HttpError);
    expect(read('es').bye).toBe('Hasta luego');
  });

  it('never writes the source, nor a key the source does not have', () => {
    const before = { text: 'x', draft: false };
    expect(() => putBack(cfg, 'en', 'bye', before)).toThrow('never edits it');
    expect(() => putBack(cfg, 'es', 'nope', before)).toThrow('not in the source catalog');
    expect(() => putBack(cfg, 'es', '__proto__', before)).toThrow('not in the source catalog');
  });
});
