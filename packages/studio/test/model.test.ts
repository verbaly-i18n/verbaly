import { describe, expect, it } from 'vitest';
import {
  forget,
  groups,
  health,
  isOutdated,
  keptCell,
  lookFirst,
  reasonFor,
  savedCell,
  toPanel,
  visible,
  waiting,
  type Cell,
  type Panel,
} from '../src/ui/model';
import { languageLine } from '../src/ui/words';

function raw(over: Partial<Parameters<typeof toPanel>[0]> = {}) {
  return {
    root: '/app',
    dir: '/app/locales',
    sourceLocale: 'en',
    locales: ['en', 'es', 'pt'],
    scanning: true,
    catalogs: {
      en: { nav: { home: 'Home' }, greet: 'Hi {name}', bye: 'Bye', gone: 'Gone' },
      es: { nav: { home: 'Inicio' }, greet: 'Hola', bye: '', gone: 'Ido' },
      pt: { nav: { home: 'Inicio' }, greet: 'Ola {name}', bye: 'Tchau', gone: '' },
    },
    origins: { 'nav.home': ['src/Nav.tsx'] },
    drafts: { pt: ['bye', 'gone'] },
    triage: { es: { 'nav.home': [{ signal: 'echo', text: 'still identical to the source' }] } },
    check: {
      broken: [{ locale: 'es', key: 'greet', severity: 'error', issue: '{name} is missing' }],
    },
    problems: [],
    ...over,
  };
}

describe('a language named __proto__', () => {
  it('shows its translations, as the answer that carries them does', () => {
    const answer = JSON.parse(
      '{"locales":["en","__proto__"],"catalogs":{"en":{"hi":"Hi"},"__proto__":{"hi":"Hola"}}}',
    );
    const [row] = toPanel(raw({ ...answer, drafts: {}, triage: {} })).rows;
    expect(row!.cells[0]).toMatchObject({ locale: '__proto__', text: 'Hola', state: 'done' });
  });
});

describe('a translation written for an older text', () => {
  const old = (more: { locale: string; key: string }[] = [], check = {}) =>
    toPanel(
      raw({
        check: {
          broken: [],
          outdated: [{ locale: 'es', key: 'gone' }, ...more],
          ...check,
        },
        drafts: {},
      }),
    );
  const cell = (panel: Panel, key: string, locale: string) =>
    panel.rows.find((r) => r.key === key)!.cells.find((c) => c.locale === locale)!;

  it('is marked on its cell, with the reason the row shows, and on no other', () => {
    const panel = old();
    expect(isOutdated(cell(panel, 'gone', 'es'))).toBe(true);
    expect(cell(panel, 'gone', 'es').state).toBe('done');
    expect(
      reasonFor(
        panel.rows.find((r) => r.key === 'gone')!,
        'es',
      ),
    ).toMatch(/older text/);
    expect(isOutdated(cell(panel, 'gone', 'pt'))).toBe(false);
    expect(isOutdated(cell(panel, 'nav.home', 'es'))).toBe(false);
  });

  // a server older than the panel, or a fixture, sends no list at all
  it('is nothing when the state names none', () => {
    const panel = toPanel(raw());
    expect(panel.rows.some((row) => row.cells.some(isOutdated))).toBe(false);
  });

  it('has its own filter, and counts among the ones worth a look', () => {
    const panel = old();
    const keys = (state: 'outdated' | 'look') =>
      visible(panel.rows, { text: '', state, locales: ['es'] }).map((row) => row.key);
    expect(keys('outdated')).toEqual(['gone']);
    expect(keys('look')).toContain('gone');
    expect(visible(panel.rows, { text: '', state: 'outdated', locales: ['pt'] })).toEqual([]);
  });

  // Proved able to fail on HEAD: the rail said "all read" and the overview that nothing waits.
  it('keeps the rail and the overview from saying that nothing is left', () => {
    const [, es, pt] = health(old());
    expect(es).toMatchObject({ locale: 'es', outdated: 1 });
    expect(languageLine(es!)).toEqual({ lead: '1 missing', rest: '1 of an older text' });
    expect(pt!.outdated).toBe(0);

    const full = { en: { a: 'New' }, es: { a: 'Viejo' }, pt: { a: 'Velho' } };
    const only = toPanel(
      raw({
        catalogs: full,
        triage: {},
        drafts: {},
        check: { broken: [], outdated: [{ locale: 'es', key: 'a' }] },
      }),
    );
    expect(waiting(only).map((task) => [task.id, task.n])).toEqual([['outdated', 1]]);
    expect(languageLine(health(only)[1]!)).toEqual({ lead: '1 of an older text', rest: '' });
    expect(languageLine(health(only)[2]!)).toEqual({ lead: 'all read', rest: '' });
    expect(
      groups(
        toPanel(
          raw({
            catalogs: { en: { 'a.b': 'New' }, es: { 'a.b': 'Viejo' }, pt: {} },
            triage: {},
            drafts: {},
            check: { broken: [], outdated: [{ locale: 'es', key: 'a.b' }] },
          }),
        ).rows,
        ['es'],
      )[0],
    ).toMatchObject({ outdated: 1 });
  });

  it('counts a broken one once, as broken: that is what has to be fixed first', () => {
    const panel = old([], {
      broken: [{ locale: 'es', key: 'gone', severity: 'error', issue: 'x' }],
    });
    expect(health(panel)[1]).toMatchObject({ broken: 1, outdated: 0 });
    expect(waiting(panel).map((task) => task.id)).not.toContain('outdated');
  });

  it('an undo loses only the key somebody wrote after it, and goes when none is left', () => {
    const undo = { locale: 'es', keys: ['a', 'b'], said: '2 read' };
    expect(forget(undo, 'pt', 'a')).toBe(undo);
    expect(forget(undo, 'es', 'c')).toBe(undo);
    const left = forget(undo, 'es', 'a');
    expect(left).toEqual({ locale: 'es', keys: ['b'], said: '2 read' });
    expect(forget(left, 'es', 'b')).toBeNull();
    expect(forget(null, 'es', 'b')).toBeNull();
  });

  it('stops being one when it is kept or written again, and goes back on undo', () => {
    const kept = cell(old(), 'gone', 'es');
    kept.state = 'draft';
    const was = keptCell(kept);
    expect(isOutdated(kept)).toBe(false);
    expect(kept.state).toBe('done');
    Object.assign(kept, was);
    expect(isOutdated(kept)).toBe(true);
    expect(kept.state).toBe('draft');

    const saved = cell(old(), 'gone', 'es');
    savedCell(saved, 'Se fue');
    expect(isOutdated(saved)).toBe(false);
  });
});

describe('the state of a cell, which is what the whole screen is coloured by', () => {
  const panel = toPanel(raw());
  const row = (key: string) => panel.rows.find((r) => r.key === key)!;
  const cell = (key: string, locale: string) => row(key).cells.find((c) => c.locale === locale)!;

  it('reads a nested catalog without asking anyone to flatten it', () => {
    expect(row('nav.home').source).toBe('Home');
    expect(cell('nav.home', 'es').text).toBe('Inicio');
  });

  it('never makes a row for the source language', () => {
    expect(panel.rows.every((r) => r.cells.every((c) => c.locale !== 'en'))).toBe(true);
    expect(panel.rows[0]!.cells.map((c) => c.locale)).toEqual(['es', 'pt']);
  });

  // Proved able to fail by dropping the broken branch: it reads as done, which is the worst answer.
  it('calls a translation broken before it calls it done', () => {
    expect(cell('greet', 'es').state).toBe('broken');
    expect(cell('greet', 'es').issue).toContain('{name}');
  });

  it('calls an empty string missing, which is what it means everywhere else', () => {
    expect(cell('bye', 'es').state).toBe('missing');
  });

  // Proved able to fail with bare lookups: constructor read as done with Object's own text.
  it('reads a key named like a member of Object as a key, in every map it looks in', () => {
    const odd = toPanel(
      raw({
        catalogs: JSON.parse(
          '{"en":{"constructor":"Builder","__proto__":"Proto"},"es":{},"pt":{"__proto__":"Proto pt"}}',
        ),
        origins: {},
        triage: {},
      }),
    );
    const named = (key: string) => odd.rows.find((r) => r.key === key)!;
    expect(odd.rows.map((r) => r.key).sort()).toEqual(['__proto__', 'constructor']);
    expect(named('constructor').origins).toEqual([]);
    expect(named('constructor').cells.map((c) => [c.text, c.state])).toEqual([
      ['', 'missing'],
      ['', 'missing'],
    ]);
    expect(named('__proto__').cells.find((c) => c.locale === 'pt')?.text).toBe('Proto pt');
  });

  // Proved able to fail by checking drafts first; effectiveDrafts only guards the server path.
  it('calls a machine translation a draft only when there is text', () => {
    expect(cell('bye', 'pt').state).toBe('draft');
    expect(cell('nav.home', 'pt').state).toBe('done');
    expect(cell('gone', 'pt').state).toBe('missing');
  });

  // Proved able to fail by storing health: a saved cell left the rail on its old count.
  it('counts each language on its own, and the source is never counted as work', () => {
    const rail = health(panel);
    const of = (locale: string) => rail.find((h) => h.locale === locale)!;
    expect(of('en').source).toBe(true);
    expect(of('es')).toMatchObject({ done: 2, broken: 1, missing: 1, draft: 0 });
    expect(of('pt')).toMatchObject({ done: 2, draft: 1, missing: 1, broken: 0 });
  });

  // Proved able to fail by dropping the signals: the row worth reading looks like the rest.
  it('carries the triage signal to the language it was measured on', () => {
    expect(cell('nav.home', 'es').reasons.map((r) => r.signal)).toEqual(['echo']);
    expect(cell('nav.home', 'pt').reasons).toEqual([]);
  });

  it('only treats an error as broken, because a warning is not a failure', () => {
    const warned = toPanel(
      raw({
        check: {
          broken: [{ locale: 'es', key: 'greet', severity: 'warning', issue: 'ru needs few' }],
        },
      }),
    );
    expect(warned.rows.find((r) => r.key === 'greet')!.cells[0]!.state).toBe('done');
  });
});

describe('what the table shows, which is the search and the filters together', () => {
  const panel: Panel = toPanel(raw());
  const all = { text: '', state: 'all' as const, locales: ['es', 'pt'] };

  it('searches the source and every shown translation, never the key', () => {
    expect(visible(panel.rows, { ...all, text: 'Inicio' }).map((r) => r.key)).toEqual(['nav.home']);
    expect(visible(panel.rows, { ...all, text: 'Home' }).map((r) => r.key)).toEqual(['nav.home']);
    expect(visible(panel.rows, { ...all, text: 'nav.home' })).toEqual([]);
  });

  // Proved able to fail by filtering over every cell: a row hides its language and still shows up.
  it('answers only about the languages you ticked', () => {
    expect(visible(panel.rows, { ...all, state: 'broken' }).map((r) => r.key)).toEqual(['greet']);
    expect(visible(panel.rows, { text: '', state: 'broken', locales: ['pt'] })).toEqual([]);
    expect(visible(panel.rows, { text: 'Tchau', state: 'all', locales: ['es'] })).toEqual([]);
  });

  it('takes the search and the filter at the same time', () => {
    expect(visible(panel.rows, { text: 'Bye', state: 'missing', locales: ['es'] })).toHaveLength(1);
    expect(visible(panel.rows, { text: 'Bye', state: 'missing', locales: ['pt'] })).toHaveLength(0);
  });

  // Proved able to fail by treating 'look' as a state: it would ask for one nobody has.
  it('shows what the triage flagged, whichever state it is in', () => {
    expect(
      visible(panel.rows, { text: '', state: 'look', locales: ['es'] }).map((r) => r.key),
    ).toEqual(['nav.home']);
    expect(visible(panel.rows, { text: '', state: 'look', locales: ['pt'] })).toEqual([]);
  });

  it('ignores the spaces around what you typed', () => {
    expect(visible(panel.rows, { ...all, text: '   ' })).toHaveLength(4);
    expect(visible(panel.rows, { ...all, text: '  Home  ' })).toHaveLength(1);
  });
});

// the order is a contract, so it is pinned on the function and not read off the markup
describe('one language on screen', () => {
  const panel = toPanel(
    raw({
      triage: {
        es: {
          'nav.home': [{ signal: 'echo', text: 'still the source text, and pt did translate it' }],
          gone: [{ signal: 'digits', text: 'the source says "2" and this one does not' }],
        },
      },
    }),
  );

  it('puts every flagged row first and keeps the rest in the order they came', () => {
    const before = panel.rows.map((r) => r.key);
    const after = lookFirst(panel.rows, 'es');
    expect(after.flagged).toBe(2);
    expect(
      after.rows
        .slice(0, 2)
        .map((r) => r.key)
        .sort(),
    ).toEqual(['gone', 'nav.home']);
    expect(after.rows.map((r) => r.key).sort()).toEqual(before.sort());
  });

  it('leaves the order alone for a language nothing flagged', () => {
    const after = lookFirst(panel.rows, 'pt');
    expect(after.flagged).toBe(0);
    expect(after.rows.map((r) => r.key)).toEqual(panel.rows.map((r) => r.key));
  });

  it('hands the column its prose, and nothing when there is no reason', () => {
    expect(
      reasonFor(
        panel.rows.find((r) => r.key === 'gone')!,
        'es',
      ),
    ).toBe('the source says "2" and this one does not');
    expect(
      reasonFor(
        panel.rows.find((r) => r.key === 'bye')!,
        'es',
      ),
    ).toBeNull();
  });

  it('joins the reasons when a row tripped more than one signal', () => {
    const many = toPanel(
      raw({
        triage: {
          es: {
            gone: [
              { signal: 'digits', text: 'the source says "2"' },
              { signal: 'url', text: 'a link changed' },
            ],
          },
        },
      }),
    );
    expect(
      reasonFor(
        many.rows.find((r) => r.key === 'gone')!,
        'es',
      ),
    ).toBe('the source says "2". a link changed');
  });

  // two chips that overlap would let the same row be in both piles, and the counts would not add up
  it('clean is exactly the rows look leaves out', () => {
    const rows = panel.rows;
    const look = visible(rows, { text: '', state: 'look', locales: ['es'] });
    const clean = visible(rows, { text: '', state: 'clean', locales: ['es'] });
    expect(look.length + clean.length).toBe(rows.length);
    expect(look.some((row) => clean.includes(row))).toBe(false);
  });
});

describe('a cell after a save shows what the server stored', () => {
  const cell = (): Cell => ({
    locale: 'es',
    text: 'Hola',
    state: 'draft',
    issue: '{name} is missing',
    reasons: [],
  });

  it('is ready with the stored text, and what was wrong with the old one is gone', () => {
    const saved = cell();
    savedCell(saved, 'Hola, {name}');
    expect(saved).toMatchObject({ text: 'Hola, {name}', state: 'done' });
    expect(saved.issue).toBeUndefined();
  });

  // a space typed over a translation is stored as '', and the cell read "ready" until a reload
  it('is missing again when the server stored no translation', () => {
    const saved = cell();
    savedCell(saved, '');
    expect(saved).toMatchObject({ text: '', state: 'missing' });
  });
});
