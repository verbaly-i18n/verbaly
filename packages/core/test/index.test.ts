import { describe, expect, it } from 'vitest';
import * as verbaly from '../src/index';
import { bindDom, createVerbaly, flatten, parse } from '../src/index';

// Pinned like the compiler's, without reading source: core carries no node types on purpose.
const VALUES = [
  'CATALOG_SCRIPT',
  'LOCALE_STORAGE_KEY',
  'RICH_TAGS',
  'VOID_TAGS',
  'alternateLinks',
  'appInstance',
  'bindDom',
  'chooseLocale',
  'createRuntime',
  'createVerbaly',
  'dateFormats',
  'flatten',
  'formats',
  'inlineMessages',
  'lateFormats',
  'listFormats',
  'localeDirection',
  'localeFromPath',
  'localeName',
  'localePath',
  'negotiateLocale',
  'normalizeLink',
  'numberFormats',
  'parse',
  'parseIcu',
  'parseTags',
  'persistLocale',
  'putOnPage',
  'relativeFormatter',
  'resolveLocale',
  'resolveRequestLocale',
  'safeAttribute',
  'safeHref',
  'scoped',
  'sharedCatalog',
  'stripLocalePath',
  'switchInPlace',
  'switchLocale',
  'warnOnce',
];

describe('public API', () => {
  it('exports the runtime surface', () => {
    expect(createVerbaly).toBeTypeOf('function');
    expect(bindDom).toBeTypeOf('function');
    expect(parse).toBeTypeOf('function');
    expect(flatten).toBeTypeOf('function');
  });

  it('exports exactly the reviewed value list', () => {
    expect(Object.keys(verbaly).sort()).toEqual(VALUES);
  });

  it('never exports t: it comes from an instance, and doctor errors when a project imports it', () => {
    expect(verbaly).not.toHaveProperty('t');
  });
});
