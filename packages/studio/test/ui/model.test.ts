import { describe, expect, it } from 'vitest';
import {
  areaOf,
  isOutdated,
  keptCell,
  marked,
  projectName,
  savedCell,
  search,
  toPanel,
  type Cell,
  type Panel,
} from '../../src/ui/logic/model';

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
    expect(cell(panel, 'gone', 'es').reasons[0]!.text).toMatch(/older text/);
    expect(isOutdated(cell(panel, 'gone', 'pt'))).toBe(false);
    expect(isOutdated(cell(panel, 'nav.home', 'es'))).toBe(false);
  });

  // a server older than the panel, or a fixture, sends no list at all
  it('is nothing when the state names none', () => {
    const panel = toPanel(raw());
    expect(panel.rows.some((row) => row.cells.some(isOutdated))).toBe(false);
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
    const greet = warned.rows.find((r) => r.key === 'greet')!.cells[0]!;
    expect(greet.state).toBe('done');
    // the old screen only counted these: the row now says which form the language asks for
    expect(greet.reasons).toEqual([{ signal: 'plural', text: 'ru needs few' }]);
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

describe('what only the source can say', () => {
  it('lists a key the code calls that nothing defines, and one only a translation has', () => {
    const panel = toPanel(
      raw({
        check: {
          broken: [],
          unknown: [{ key: 'cta.buy', files: ['src/Cart.tsx'] }],
          extra: [{ locale: 'es', key: 'stray', files: [] }],
        },
      }),
    );
    expect(panel.undefined).toEqual([{ key: 'cta.buy', files: ['src/Cart.tsx'] }]);
    expect(panel.extra).toEqual([{ locale: 'es', key: 'stray', files: [] }]);
    const keys = panel.rows.map((row) => row.key);
    expect(keys).not.toContain('cta.buy');
    expect(keys).not.toContain('stray');
  });

  it('has empty lists when the state names none', () => {
    expect(toPanel(raw())).toMatchObject({ undefined: [], extra: [] });
  });
});

describe('a language whose catalog cannot be read', () => {
  // Proved able to fail by keeping it in the targets: 44 texts of a file with a typo read "missing"
  it('is named apart and never shown as a language with everything missing', () => {
    const problems = [{ scope: 'es', message: 'es.json is not valid JSON' }];
    const panel = toPanel(raw({ catalogs: { en: { a: 'A' }, es: {}, pt: { a: 'A' } }, problems }));
    expect(panel.targets).toEqual(['pt']);
    expect(panel.unreadable).toEqual(['es']);
    expect(panel.rows[0]!.cells.map((cell) => cell.locale)).toEqual(['pt']);
  });
});

describe('the area a text belongs to', () => {
  it('is the first segment of a key somebody named', () => {
    expect(areaOf('checkout.pay', ['src/Cart.tsx'])).toBe('checkout');
  });

  it('is the file that uses it when the key is generated and says nothing', () => {
    expect(areaOf('3QrnpcvP', ['src/Inbox.tsx', 'src/Nav.tsx'])).toBe('Inbox');
    expect(areaOf('3QrnpcvP', [])).toBe('');
  });

  it('is the folder when the framework names the file', () => {
    expect(areaOf('x', ['src/routes/pricing/+page.svelte'])).toBe('pricing');
    expect(areaOf('x', ['app/(shop)/cart/page.tsx'])).toBe('cart');
    expect(areaOf('x', ['app/cart/[id]/page.tsx'])).toBe('cart');
    expect(areaOf('x', ['pages/index.vue'])).toBe('pages');
    expect(areaOf('x', ['index.ts'])).toBe('index');
  });

  // the strip draws one stretch per area, so an area in two places would be drawn twice
  it('keeps the texts of one area together, in the order the catalog first names it', () => {
    const en = { 'a.1': '1', 'b.1': '2', 'a.2': '3', 'b.2': '4' };
    const panel = toPanel(raw({ catalogs: { en, es: {}, pt: {} }, triage: {}, drafts: {} }));
    expect(panel.rows.map((row) => row.key)).toEqual(['a.1', 'a.2', 'b.1', 'b.2']);
  });
});

describe('names a person would type', () => {
  it('names the catalogs from the root, on either kind of path', () => {
    expect(toPanel(raw()).dir).toBe('locales');
    const win = raw({ root: 'C:\\code\\app', dir: 'C:\\code\\app\\src\\locales' });
    expect(toPanel(win).dir).toBe('src/locales');
  });

  it('calls the project by its folder', () => {
    expect(projectName('/home/you/app')).toBe('app');
    expect(projectName('C:\\code\\app\\')).toBe('app');
  });
});

const searched = toPanel({
  root: '/app',
  dir: '/app/locales',
  sourceLocale: 'en',
  locales: ['en', 'es', 'pt'],
  scanning: true,
  catalogs: {
    en: { a: 'The key to the door', b: 'Cart', c: 'Welcome {name}' },
    es: { a: 'La llave de la puerta', b: 'Clave de acceso', c: 'Bienvenido' },
    pt: { a: 'A chave da porta', b: 'Carrinho', c: 'Bem-vindo {name}' },
  },
  origins: {},
  drafts: { pt: ['b'] },
  triage: {},
  check: { broken: [{ locale: 'es', key: 'c', severity: 'error', issue: '{name} is missing' }] },
  problems: [],
});

describe('search reads every language, which is the whole reason the sheet exists', () => {
  // Proved able to fail by filtering on the ticked locales: "Clave" only lives in Spanish.
  it('finds a word that only one language has, with no language ticked anywhere', () => {
    const hits = search(searched, 'clave');
    expect(hits).toHaveLength(1);
    expect(hits[0]!.key).toBe('b');
  });

  // Proved able to fail by dropping locales from the hit: the table already cannot say this.
  it('names the language it matched in, which is what a filtered table cannot do', () => {
    expect(search(searched, 'clave')[0]!.locales).toEqual(['es']);
    expect(search(searched, 'chave')[0]!.locales).toEqual(['pt']);
  });

  it('names every language when more than one matches, source included', () => {
    expect(search(searched, 'key')[0]!.locales).toEqual(['en']);
    expect(search(searched, 'a')[0]!.locales.length).toBeGreaterThan(1);
  });

  it('never matches the key itself, because nobody remembers a hash', () => {
    expect(search(searched, 'b')).not.toContainEqual(
      expect.objectContaining({ key: 'b', locales: [] }),
    );
    expect(search(searched, 'zzz')).toEqual([]);
  });

  it('is case insensitive and trims, because a search box collects both', () => {
    expect(search(searched, '  CLAVE ')).toHaveLength(1);
  });

  it('answers nothing for an empty query instead of every message', () => {
    expect(search(searched, '   ')).toEqual([]);
  });

  it('stops at the limit, because a sheet shows the first few and not a report', () => {
    expect(search(searched, 'a', 1)).toHaveLength(1);
  });
});

describe('marked', () => {
  it('splits the text around what you typed, so no markup is built by hand', () => {
    expect(marked('Clave de acceso', 'clave')).toEqual(['', 'Clave', ' de acceso']);
    expect(marked('La llave', 'lave')).toEqual(['La l', 'lave', '']);
  });

  it('leaves the text whole when the needle is not in it', () => {
    expect(marked('Cart', 'zzz')).toEqual(['Cart', '', '']);
  });
});
