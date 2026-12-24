import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { headLine, projectLines } from '../../src/terminal/lines';
import type { RawState } from '../../src/ui/logic/model';

const TEXTS = { a: 'One', b: 'Two {n}', c: 'Three' };

// a project with the catalogs given, and nothing else known of it
function state(catalogs: Record<string, object>, over: Partial<RawState> = {}): RawState {
  return {
    root: '/app',
    dir: 'locales',
    sourceLocale: 'en',
    locales: ['en', ...Object.keys(catalogs)],
    scanning: true,
    catalogs: { en: TEXTS, ...catalogs } as RawState['catalogs'],
    origins: {},
    drafts: {},
    triage: {},
    check: { broken: [] },
    problems: [],
    ...over,
  };
}

const said = (raw: RawState) => projectLines(raw).map(stripVTControlCharacters);
const DONE = { a: 'Uno', b: 'Dos {n}', c: 'Tres' };

describe('what the terminal says when Studio starts', () => {
  it('says what each language needs in the words of the panel, the worst first', () => {
    const raw = state(
      { pt: { ...DONE, c: '' }, fr: DONE, es: { ...DONE, b: 'Dos', c: '' }, de: DONE },
      {
        check: {
          broken: [
            { locale: 'es', key: 'b', severity: 'error', issue: 'the translation lost {n}' },
          ],
        },
        drafts: { de: ['a', 'b'] },
      },
    );
    expect(said(raw)).toEqual([
      '  ✗ es   1 breaks your site · 1 missing',
      '  ⚠ pt   1 missing',
      '  ✓ fr and de are ready',
      '    2 more are unread, with nothing odd in them.',
    ]);
  });

  it('says what is unread of a language that needs work in its own line', () => {
    const raw = state({ de: { ...DONE, c: '' } }, { drafts: { de: ['a'] } });
    expect(said(raw)[0]).toBe('  ⚠ de   1 missing · 1 unread');
    const calm = state({ de: DONE }, { drafts: { de: ['a'] } });
    expect(said(calm)).toEqual(['  ✓ de is ready', '    1 is unread, with nothing odd in it.']);
  });

  it('is one line when there is nothing to do', () => {
    expect(said(state({ es: DONE, pt: DONE, de: DONE }))).toEqual(['  ✓ es, pt, and de are ready']);
  });

  it('counts what an agent approved as ready, as the panel does', () => {
    const raw = state({ es: DONE }, { approvedByAgent: { es: ['a'] } });
    expect(said(raw)).toEqual(['  ✓ es is ready']);
  });

  it('stays short with many languages, the eight that need the most and how many are left', () => {
    const many = Array.from({ length: 12 }, (_, i) => [
      `x${i}`,
      i < 10 ? { ...DONE, a: '' } : DONE,
    ]);
    const lines = said(state(Object.fromEntries(many)));
    expect(lines).toHaveLength(10);
    expect(lines[8]).toBe('    and 2 more languages');
    expect(lines[9]).toBe('  ✓ x10 and x11 are ready');
    const ready = Array.from({ length: 9 }, (_, i) => [`y${i}`, DONE]);
    expect(said(state(Object.fromEntries(ready)))).toEqual(['  ✓ 9 languages are ready']);
  });

  it('names what it could not read, and a key the code calls with no text', () => {
    const raw = state(
      { es: DONE, fr: {} },
      {
        problems: [{ scope: 'fr', message: 'locales/fr.json is not valid JSON' }],
        check: { broken: [], unknown: [{ key: 'gone', files: ['src/a.ts'] }] },
      },
    );
    expect(said(raw)).toEqual([
      '  ✗ fr: locales/fr.json is not valid JSON',
      '  ✗ 1 key in your code with no text',
      '  ✓ es is ready',
    ]);
  });

  it('says there is no other language yet, and nothing at all in an empty project', () => {
    expect(said(state({}))).toEqual(['    3 texts in en, and no other language yet']);
    expect(said(state({}, { catalogs: { en: {} } }))).toEqual([]);
  });

  // ACCESSIBILITY.md promises it: a color never says something the words do not
  it('reads the same with no color', () => {
    const plain = stripVTControlCharacters(headLine('1.2.3', 324));
    expect(plain.trim()).toBe('Verbaly Studio  1.2.3  ready in 324 ms');
  });
});
