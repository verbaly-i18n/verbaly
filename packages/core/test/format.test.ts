import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseIcu } from '../src/icu';
import { createVerbaly } from '../src/verbaly';
import { relativeFormatter } from '../src/relative';
import { numberFormat } from '../src/intl';

const v = createVerbaly({
  locale: 'es',
  messages: {
    es: {
      greeting: 'Hola {name}',
      farewell: 'Adiós {name}',
      inbox: '{count | =0: sin mensajes | one: un mensaje | other: # mensajes}',
      pronoun: '{gender | male: él | female: ella | other: elle}',
      braces: 'Usa {{clave}} literal',
      pipes: '{state | on: activo || encendido | other: apagado}',
      nested: '{count | one: {name} tiene un punto | other: {name} tiene # puntos}',
      price: 'Total: {amount:currency/EUR}',
    },
    en: {
      greeting: 'Hello {name}',
      inbox: '{count | =0: no messages | one: one message | other: # messages}',
      num: '{n:number}',
      int: '{n:integer}',
      pct: '{n:percent}',
      when: '{d:date/long}',
      loud: '{word:upper}',
      ago: '{d:relative}',
      agoDays: '{n:relative/day}',
      items: '{xs:list}',
      itemsOr: '{xs:list/or}',
      dist: '{n:unit/kilometer}',
      badUnit: '{n:unit/blorp}',
      weird: '{n:frobnicate}',
      noOther: '{n | one: uno}',
      noOther2: '{n | one: single}',
      curNoArg: '{amount:currency}',
      unitNoArg: '{n:unit}',
      clock: '{d:time}',
      clockMed: '{d:time/medium}',
      datePlain: '{d:date}',
      agoBad: '{d:relative/century}',
      agoDays2: '{d:relative/day}',
      maybe: '{x}',
    },
    pt: {
      inbox: '{count | one: uma mensagem | other: # mensagens}',
    },
  },
  formatters: {
    upper: (value) => String(value).toUpperCase(),
    // the compiler wires this when a catalog message uses it, so the tests wire it the same way
    relative: relativeFormatter,
  },
});

describe('interpolation', () => {
  it('replaces params', () => {
    expect(v.t('greeting', { name: 'Aron' })).toBe('Hola Aron');
  });

  it('keeps placeholder when param missing, and warns once naming the message', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // @ts-expect-error params required
    expect(v.t('greeting')).toBe('Hola {name}');
    // @ts-expect-error params required
    expect(v.t('greeting')).toBe('Hola {name}');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0]).toContain('missing param "name" in "greeting"');
    spy.mockRestore();
  });

  it('warns again for another message missing the same param name', () => {
    // deduping by param name alone left every message after the first one silent
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // @ts-expect-error params required
    expect(v.t('farewell')).toBe('Adiós {name}');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0]).toContain('in "farewell"');
    spy.mockRestore();
  });

  it('escapes double braces', () => {
    expect(v.t('braces')).toBe('Usa {clave} literal');
  });
});

describe('plurals', () => {
  it('selects exact match first', () => {
    expect(v.t('inbox', { count: 0 })).toBe('sin mensajes');
  });

  it('selects one in es', () => {
    expect(v.t('inbox', { count: 1 })).toBe('un mensaje');
  });

  it('selects other with # in es', () => {
    expect(v.t('inbox', { count: 3 })).toBe('3 mensajes');
  });

  it('works in pt', () => {
    v.setLocale('pt');
    expect(v.t('inbox', { count: 1 })).toBe('uma mensagem');
    expect(v.t('inbox', { count: 5 })).toBe('5 mensagens');
    v.setLocale('es');
  });

  it('nests placeholders inside variants', () => {
    expect(v.t('nested', { count: 2, name: 'Ana' })).toBe('Ana tiene 2 puntos');
  });
});

describe('select', () => {
  it('matches string values', () => {
    expect(v.t('pronoun', { gender: 'female' })).toBe('ella');
  });

  it('falls back to other', () => {
    expect(v.t('pronoun', { gender: 'x' })).toBe('elle');
  });

  it('escapes double pipes', () => {
    expect(v.t('pipes', { state: 'on' })).toBe('activo | encendido');
  });
});

describe('formatters', () => {
  it('formats currency', () => {
    expect(v.t('price', { amount: 5 })).toContain('€');
  });

  it('formats numbers per locale', () => {
    v.setLocale('en');
    expect(v.t('num', { n: 1234.56 })).toBe('1,234.56');
    expect(v.t('int', { n: 3.7 })).toBe('4');
    expect(v.t('pct', { n: 0.5 })).toBe('50%');
    v.setLocale('es');
  });

  it('a number with an argument it cannot read renders the number and names the argument', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const own = createVerbaly({ locale: 'en', messages: { en: { short: '{n:number/compact}' } } });
    expect(own.t('short', { n: 12345 })).toBe('12,345');
    expect(warn).toHaveBeenCalledWith(
      '[verbaly] {n:number} in "short" does not know the style "compact"',
    );
    warn.mockRestore();
  });

  it('formats dates', () => {
    v.setLocale('en');
    const result = v.t('when', { d: new Date(2026, 0, 15) });
    expect(result).toContain('January');
    expect(result).toContain('2026');
    v.setLocale('es');
  });

  it('applies custom formatters', () => {
    v.setLocale('en');
    expect(v.t('loud', { word: 'hola' })).toBe('HOLA');
    v.setLocale('es');
  });
});

describe('relative time', () => {
  it('formats number + unit', () => {
    v.setLocale('en');
    expect(v.t('agoDays', { n: 3 })).toBe('in 3 days');
    expect(v.t('agoDays', { n: -1 })).toBe('yesterday'); // numeric: auto
    v.setLocale('es');
  });

  it('auto-picks the unit from a Date', () => {
    v.setLocale('en');
    const twoHoursAgo = new Date(Date.now() - 2 * 3600 * 1000);
    expect(v.t('ago', { d: twoHoursAgo })).toBe('2 hours ago');
    const inTenMin = new Date(Date.now() + 10 * 60 * 1000 + 500);
    expect(v.t('ago', { d: inTenMin })).toBe('in 10 minutes');
    v.setLocale('es');
  });

  it('number without unit warns naming the message and falls back to String', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    v.setLocale('en');
    expect(v.t('ago', { d: 5 })).toBe('5');
    expect(spy.mock.calls[0]![0]).toContain('{d:relative} in "ago" needs an argument like /day');
    v.setLocale('es');
    spy.mockRestore();
  });

  it('a value that is neither number nor Date warns and renders plain', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    v.setLocale('en');
    expect(v.t('agoDays', { n: 'yesterday' as unknown as number })).toBe('yesterday');
    expect(spy.mock.calls[0]![0]).toContain('needs a number or a Date');
    v.setLocale('es');
    spy.mockRestore();
  });
});

describe('lists', () => {
  it('formats conjunction and disjunction', () => {
    v.setLocale('en');
    expect(v.t('items', { xs: ['a', 'b', 'c'] })).toBe('a, b, and c');
    expect(v.t('itemsOr', { xs: ['a', 'b'] })).toBe('a or b');
    v.setLocale('es');
    v.addMessages('es', { items: '{xs:list}' });
    expect(v.t('items', { xs: ['a', 'b', 'c'] })).toBe('a, b y c');
  });

  it('auto-formats each item per locale', () => {
    v.setLocale('en');
    expect(v.t('items', { xs: [1000, 2000] })).toBe('1,000 and 2,000');
    v.setLocale('es');
  });

  it('non-array warns and falls back to String', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    v.setLocale('en');
    expect(v.t('items', { xs: 'solo' as unknown as string[] })).toBe('solo');
    expect(spy.mock.calls[0]![0]).toContain('{xs:list} in "items" needs an array');
    v.setLocale('es');
    spy.mockRestore();
  });
});

describe('units', () => {
  it('formats with Intl unit style', () => {
    v.setLocale('en');
    expect(v.t('dist', { n: 3 })).toBe('3 km');
    v.setLocale('es');
  });

  it('invalid unit warns once and falls back', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    v.setLocale('en');
    expect(v.t('badUnit', { n: 3 })).toBe('3');
    expect(v.t('badUnit', { n: 3 })).toBe('3');
    expect(spy).toHaveBeenCalledTimes(1);
    v.setLocale('es');
    spy.mockRestore();
  });

  it('invalid currency code warns and falls back: never throws', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bad = createVerbaly({ locale: 'en', messages: { en: { p: '{amount:currency/US}' } } });
    expect(bad.t('p', { amount: 5 })).toBe('5');
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });

  it('invalid date/time style warns and falls back: never throws', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bad = createVerbaly({
      locale: 'en',
      messages: { en: { d: '{d:date/bogus}', t: '{d:time/bogus}' } },
    });
    const date = new Date('2026-01-01T00:00:00Z');
    // the date in the default style, as a number with a style it cannot read is still the number
    const en = (options?: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat('en', options).format(date);
    expect(bad.t('d', { d: date })).toBe(en());
    expect(bad.t('t', { d: date })).toBe(en({ timeStyle: 'short' }));
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
  });

  it('invalid date value degrades instead of crashing', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bad = createVerbaly({ locale: 'en', messages: { en: { d: '{d:date/short}' } } });
    expect(() => bad.t('d', { d: 'garbage' })).not.toThrow();
    spy.mockRestore();
  });

  it('invalid Date object warns and falls back in auto, hash and list: never throws', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bad = createVerbaly({
      locale: 'en',
      messages: { en: { auto: '{d}', hash: '{d | other: seen #}', list: '{d:list}' } },
    });
    const invalid = new Date(NaN);
    expect(bad.t('auto', { d: invalid })).toBe(String(invalid));
    expect(bad.t('hash', { d: invalid })).toBe(`seen ${String(invalid)}`);
    expect(bad.t('list', { d: [invalid] })).toBe(String(invalid));
    expect(spy).toHaveBeenCalled();
    spy.mockRestore();
  });
});

describe('unknown format', () => {
  it('warns once and falls back to String', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    v.setLocale('en');
    expect(v.t('weird', { n: 7 })).toBe('7');
    expect(v.t('weird', { n: 8 })).toBe('8');
    expect(spy).toHaveBeenCalledTimes(1);
    v.setLocale('es');
    spy.mockRestore();
  });
});

describe('format fallbacks', () => {
  it('warns naming the message when no variant matches and other is absent', () => {
    // the gate catches this at build time, but a catalog from a loader or a CMS never crosses it
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    v.setLocale('en');
    expect(v.t('noOther', { n: 5 })).toBe('');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0]).toContain('no case matched for {n} in "noOther"');
    expect(v.t('noOther', { n: 7 })).toBe('');
    expect(spy).toHaveBeenCalledTimes(1); // the count stays out of the warn: bounded dedupe
    v.setLocale('es');
    spy.mockRestore();
  });

  it('warns again for another message with the same missing other', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    v.setLocale('en');
    expect(v.t('noOther2', { n: 5 })).toBe('');
    expect(spy.mock.calls[0]![0]).toContain('in "noOther2"');
    v.setLocale('es');
    spy.mockRestore();
  });

  it('currency and unit without an argument warn and fall back to String', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    v.setLocale('en');
    expect(v.t('curNoArg', { amount: 5 })).toBe('5');
    expect(v.t('unitNoArg', { n: 5 })).toBe('5');
    expect(spy.mock.calls[0]![0]).toContain('{amount:currency} in "curNoArg" needs an argument');
    expect(spy.mock.calls[1]![0]).toContain('{n:unit} in "unitNoArg" needs an argument');
    v.setLocale('es');
    spy.mockRestore();
  });

  it('formats time with default and explicit styles', () => {
    v.setLocale('en');
    const d = new Date(2026, 0, 15, 14, 30, 45);
    expect(v.t('clock', { d })).toContain('2:30');
    expect(v.t('clockMed', { d })).toContain('45');
    v.setLocale('es');
  });

  it('formats a date without a style argument', () => {
    v.setLocale('en');
    expect(v.t('datePlain', { d: new Date(2026, 0, 15) })).toContain('2026');
    v.setLocale('es');
  });

  it('null params render as empty string', () => {
    v.setLocale('en');
    expect(v.t('maybe', { x: null })).toBe('');
    v.setLocale('es');
  });
});

describe('relative time with explicit unit', () => {
  it('rounds a Date into the requested unit', () => {
    v.setLocale('en');
    const inThreeDays = new Date(Date.now() + 3 * 86400 * 1000 + 1000);
    expect(v.t('agoDays2', { d: inThreeDays })).toBe('in 3 days');
    v.setLocale('es');
  });

  it('invalid unit on a Date warns and falls back to String', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    v.setLocale('en');
    const d = new Date();
    expect(v.t('agoBad', { d })).toBe(String(d));
    // the warn names both suspects: an invalid Date lands in the same catch as an invalid unit
    expect(spy).toHaveBeenCalledWith(
      expect.stringContaining('{d:relative} in "agoBad" cannot format'),
    );
    v.setLocale('es');
    spy.mockRestore();
  });

  it('an invalid Date names the Date and not the unit it was asked for', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    v.setLocale('en');
    const invalid = new Date(NaN);
    expect(v.t('agoDays2', { d: invalid })).toBe(String(invalid));
    expect(spy.mock.calls[0]![0]).toContain('cannot format an invalid Date as "day"');
    v.setLocale('es');
    spy.mockRestore();
  });
});

describe('a relative time picks its unit after rounding', () => {
  const at = createVerbaly({
    locale: 'en',
    messages: { en: { when: '{d:relative}', days: '{d:relative/day}' } },
    formatters: { relative: relativeFormatter },
  });
  const NOW = new Date('2026-12-22T12:00:00Z').getTime();
  const ago = (seconds: number, key: 'when' | 'days' = 'when'): string =>
    at.t(key, { d: new Date(NOW - seconds * 1000) });
  const HOUR = 3600;
  const DAY = 24 * HOUR;

  beforeEach(() => void vi.useFakeTimers({ now: NOW }));
  afterEach(() => void vi.useRealTimers());

  it('never says 60 seconds, 60 minutes, 24 hours, 7 days or 12 months', () => {
    expect(ago(59.7)).toBe('1 minute ago');
    expect(ago(59.7 * 60)).toBe('1 hour ago');
    expect(ago(23.7 * HOUR)).toBe('yesterday');
    expect(ago(6.8 * DAY)).toBe('last week');
    expect(ago(350 * DAY)).toBe('last year');
    expect(ago(-59.7)).toBe('in 1 minute');
  });

  it('keeps the smaller unit until it rounds up into the next one', () => {
    expect(ago(59)).toBe('59 seconds ago');
    expect(ago(59 * 60)).toBe('59 minutes ago');
    expect(ago(23 * HOUR)).toBe('23 hours ago');
    expect(ago(6 * DAY)).toBe('6 days ago');
    expect(ago(28 * DAY)).toBe('4 weeks ago');
    expect(ago(340 * DAY)).toBe('11 months ago');
  });

  it('leaves a unit the message names alone', () => {
    expect(ago(6.8 * DAY, 'days')).toBe('7 days ago');
  });
});

describe('a bigint is a number', () => {
  // past 2^53 a Number has already lost the last digits, which is why someone holds a bigint
  const BIG = 12345678901234567890n;
  // typed as a string: the params of a literal are read in the syntax of Verbaly, not in ICU
  const OFFSET: string =
    '{n, plural, offset:1 =1 {you} one {you and # other} other {you and # others}}';
  const w = createVerbaly({
    locale: 'en',
    icu: parseIcu,
    messages: {
      en: {
        plain: '{n}',
        plural: '{n | =0: none | one: # item | other: # items}',
        styled: '{n:number}',
        price: '{n:currency/EUR}',
        share: '{n:percent}',
        rest: OFFSET,
      },
    },
  });

  it('takes its separators and its plural form', () => {
    expect(w.t('plain', { n: 1234567n })).toBe('1,234,567');
    expect(w.t('plural', { n: 0n })).toBe('none');
    expect(w.t('plural', { n: 1n })).toBe('1 item');
    expect(w.t('plural', { n: 1200n })).toBe('1,200 items');
  });

  it('keeps every digit in every numeric format', () => {
    expect(w.t('plain', { n: BIG })).toBe('12,345,678,901,234,567,890');
    expect(w.t('plural', { n: BIG })).toBe('12,345,678,901,234,567,890 items');
    expect(w.t('styled', { n: BIG })).toBe('12,345,678,901,234,567,890');
    expect(w.t('price', { n: BIG })).toBe('€12,345,678,901,234,567,890.00');
    expect(w.t('share', { n: 2n })).toBe('200%');
  });

  it('does not throw in a plural with an offset', () => {
    expect(w.t('rest', { n: 1n })).toBe('you');
    expect(w.t('rest', { n: 2n })).toBe('you and 1 other');
    expect(w.t('rest', { n: 5n })).toBe('you and 4 others');
  });
});

describe('more format paths', () => {
  const w = createVerbaly({
    locale: 'en',
    messages: { en: { listUnit: '{xs:list/unit}', auto: '{d}' } },
  });

  it('list/unit uses the unit list type', () => {
    expect(w.t('listUnit', { xs: ['5m', '30s'] })).toContain('5m');
  });

  it('auto-formats a Date value with no explicit format', () => {
    const d = new Date('2020-06-15T12:00:00Z');
    expect(w.t('auto', { d })).toBe(new Intl.DateTimeFormat('en').format(d));
  });

  it('relative Date under a second falls back to the seconds unit', () => {
    const rel = createVerbaly({
      locale: 'en',
      messages: { en: { now: '{d:relative}' } },
      formatters: { relative: relativeFormatter },
    });
    // a Date essentially at "now": no unit threshold matched, seconds fallback
    expect(rel.t('now', { d: new Date() })).toMatch(/second|now/);
  });
});

describe('a warn never carries a runtime value', () => {
  it('dedupes a bad relative unit across every count the ui walks through', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bad = createVerbaly({
      locale: 'en',
      messages: { en: { n: '{n:relative/xx}' } },
      formatters: { relative: relativeFormatter },
    });
    for (let i = 0; i < 20; i++) bad.t('n', { n: i });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0]).toContain('cannot format a number as "xx"');
    spy.mockRestore();
  });

  it('dedupes an unformattable date across every value a cms sends', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bad = createVerbaly({ locale: 'en', messages: { en: { cms: '{d:date}' } } });
    for (const value of ['zz', 'zzz', 'zzzz']) bad.t('cms', { d: value });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0]![0]).toContain('{d:date} in "cms" cannot format a string');
    spy.mockRestore();
  });

  it('names the message on every degradation, not only on the ones added last', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bad = createVerbaly({
      locale: 'en',
      messages: {
        en: { price: '{p:currency/XYZW}', dist: '{n:unit/parsec}', odd: '{n:wat}' },
      },
    });
    bad.t('price', { p: 5 });
    bad.t('dist', { n: 3 });
    bad.t('odd', { n: 1 });
    const said = spy.mock.calls.map((call) => String(call[0]));
    expect(said[0]).toContain('{p:currency} in "price"');
    expect(said[1]).toContain('{n:unit} in "dist"');
    expect(said[2]).toContain('{n:wat} in "odd"');
    spy.mockRestore();
  });
});

describe('intl cache cap', () => {
  it('reuses cached formatters', () => {
    expect(numberFormat('en')).toBe(numberFormat('en'));
  });

  it('evicts oldest entries past the cap', () => {
    const first = numberFormat('en-x-cap');
    for (let i = 0; i < 200; i++) numberFormat(`en-x-f${i}`);
    expect(numberFormat('en-x-cap')).not.toBe(first);
  });
});

describe('what a formatted value costs on every call', () => {
  const day = new Date(2026, 11, 23, 15, 4, 5);
  const messages = {
    plainDate: '{d}',
    date: '{d:date}',
    dateLong: '{d:date/long}',
    dateShort: '{d:date/short}',
    time: '{d:time}',
    timeMedium: '{d:time/medium}',
    plain: '{n}',
    number: '{n:number}',
    integer: '{n:integer}',
    percent: '{n:percent}',
    euro: '{n:currency/EUR}',
    dollar: '{n:currency/USD}',
    km: '{n:unit/kilometer}',
    kg: '{n:unit/kilogram}',
  };

  it('never writes a date out as text to find out that it can', () => {
    const d = new Date(day);
    const written = vi.fn(() => 'written out');
    Object.defineProperty(d, 'toString', { value: written });
    const { t } = createVerbaly({ locale: 'en-IE', messages: { 'en-IE': messages } });
    const long = new Intl.DateTimeFormat('en-IE', { dateStyle: 'long' }).format(day);
    expect(t('dateLong', { d })).toBe(long);
    expect(written).not.toHaveBeenCalled();
  });

  it('names a formatter without writing its options as JSON', () => {
    const { t } = createVerbaly({ locale: 'en-IN', messages: { 'en-IN': messages } });
    const spy = vi.spyOn(JSON, 'stringify');
    t('euro', { n: 1 });
    t('percent', { n: 1 });
    t('dateLong', { d: day });
    t('time', { d: day });
    const calls = spy.mock.calls.length;
    spy.mockRestore();
    expect(calls).toBe(0);
  });

  // two formats under one name would paint the second with the options of the first
  it('keeps every format its own formatter, whichever a page asks for first', () => {
    const number = (options?: Intl.NumberFormatOptions) =>
      new Intl.NumberFormat('en-SG', options).format(1234.5);
    const date = (options?: Intl.DateTimeFormatOptions) =>
      new Intl.DateTimeFormat('en-SG', options).format(day);
    const expected: Record<keyof typeof messages, string> = {
      plainDate: date(),
      date: date(),
      dateLong: date({ dateStyle: 'long' }),
      dateShort: date({ dateStyle: 'short' }),
      time: date({ timeStyle: 'short' }),
      timeMedium: date({ timeStyle: 'medium' }),
      plain: number(),
      number: number(),
      integer: number({ maximumFractionDigits: 0 }),
      percent: number({ style: 'percent' }),
      euro: number({ style: 'currency', currency: 'EUR' }),
      dollar: number({ style: 'currency', currency: 'USD' }),
      km: number({ style: 'unit', unit: 'kilometer' }),
      kg: number({ style: 'unit', unit: 'kilogram' }),
    };
    const { t } = createVerbaly({ locale: 'en-SG', messages: { 'en-SG': messages } });
    const keys = Object.keys(messages) as Array<keyof typeof messages>;
    // forwards builds them all, and backwards reads each one back after every other
    for (const key of [...keys, ...keys.reverse()]) {
      expect([key, t(key, { n: 1234.5, d: day })]).toEqual([key, expected[key]]);
    }
  });

  // the name of a formatter is built from the message, so its argument cannot pass for no argument
  it('still says a style is wrong when the plain date was painted before it', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { t } = createVerbaly({
      locale: 'en-ZA',
      messages: {
        'en-ZA': { ok: '{d:date} {d:time}', bad: '{d:date/undefined}', cut: '{d:time/}' },
      },
    });
    t('ok', { d: day });
    t('bad', { d: day });
    t('cut', { d: day });
    const said = spy.mock.calls.flat().join('\n');
    expect(said).toContain('does not know the style "undefined"');
    expect(said).toContain('{d:time} in "cut" does not know the style ""');
    spy.mockRestore();
  });
});

describe('relative without its formatter', () => {
  it('says it is not loaded, which reads nothing like an unknown format', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const bare = createVerbaly({ locale: 'en', messages: { en: { when: '{d:relative/day}' } } });

    expect(bare.t('when', { d: 3 })).toBe('3');
    expect(spy.mock.calls[0]![0]).toContain('is not loaded');
    expect(spy.mock.calls[0]![0]).toContain('pass relativeFormatter');
    spy.mockRestore();
  });

  it('a formatter now knows both the param and the message it was called for', () => {
    const seen: Array<Record<string, unknown>> = [];
    const spy = createVerbaly({
      locale: 'en',
      messages: { en: { total: 'Total {amount:money}' } },
      formatters: {
        money: (value, locale, arg, info) => {
          seen.push({ ...info, locale, arg });
          return String(value);
        },
      },
    });

    spy.t('total', { amount: 5 });
    expect(seen[0]).toEqual({ param: 'amount', key: 'total', locale: 'en', arg: undefined });
  });
});

// its own locale because warnOnce is module-level and every warn text here carries one
describe('a numeric format never renders NaN in silence', () => {
  const n = createVerbaly({
    locale: 'en-NZ',
    messages: {
      'en-NZ': {
        price: '{amount:currency/EUR}',
        pct: '{p:percent}',
        whole: '{i:integer}',
        plain: '{x:number}',
        far: '{d:unit/kilometer}',
        bare: '{c}',
        counted: '{c | one: # item | other: # items}',
      },
    },
  });

  it('degrades to the plain value with a warn instead of printing NaN', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(n.t('price', { amount: 'abc' })).toBe('abc');
    expect(n.t('pct', { p: 'x' })).toBe('x');
    expect(n.t('whole', { i: 'x' })).toBe('x');
    expect(n.t('plain', { x: 'x' })).toBe('x');
    expect(n.t('far', { d: 'far' })).toBe('far');
    expect(spy).toHaveBeenCalledTimes(5);
    expect(spy.mock.calls[0]![0]).toContain('{amount:currency} in "price" cannot format a string');
    spy.mockRestore();
  });

  it('catches the zero that looks right, which is the one nobody would question', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // Number(null) and Number('') are both 0, so currency used to answer a confident €0.00
    expect(n.t('price', { amount: null })).toBe('null');
    expect(spy.mock.calls[0]![0]).toContain('cannot format null as a number');
    spy.mockRestore();
  });

  it('says NaN, because describing it as "a number" names nothing', () => {
    const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(n.t('bare', { c: NaN })).toBe('NaN');
    expect(n.t('counted', { c: NaN })).toBe('NaN items');
    expect(spy.mock.calls[0]![0]).toContain('NaN in "bare" renders as plain text');
    // NaN is typeof number, so without its own branch this line reads "a number as a number"
    expect(n.t('price', { amount: NaN })).toBe('NaN');
    expect(spy.mock.calls.at(-1)![0]).toContain('cannot format NaN as a number');
    spy.mockRestore();
  });

  it('still formats every number it always formatted', () => {
    expect(n.t('plain', { x: 1234.5 })).toBe(numberFormat('en-NZ').format(1234.5));
    expect(n.t('whole', { i: '42' })).toBe('42');
    expect(n.t('counted', { c: 1 })).toBe('1 item');
    expect(n.t('pct', { p: 0.5 })).toContain('50');
  });
});

describe('a param that cannot become text', () => {
  // JSON.parse gives you this shape for free, so a CMS payload or a lazy catalog can carry one
  const hostile = JSON.parse('{"toString":{}}') as unknown;

  const FORMATS = [
    '{v}',
    '{v:number}',
    '{v:integer}',
    '{v:percent}',
    '{v:currency/EUR}',
    '{v:unit/kilometer}',
    '{v:date}',
    '{v:time}',
    '{v:list}',
    '{v | one: a | other: b}',
    '{v | one: # a | other: # b}',
    'before {v} after',
  ];

  // found by fast-check on one seed: the degradation path coerced too, so the net crashed
  it('never takes t() down, whatever the message asks for', () => {
    for (const message of FORMATS) {
      const v = createVerbaly({ locale: 'en', messages: { en: { m: message } } });
      expect(typeof v.t('m', { v: hostile }), message).toBe('string');
    }
  });

  // Proved able to fail by removing the try in formatParam: the first case throws a TypeError.
  it('renders as nothing and says so once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const v = createVerbaly({ locale: 'en', messages: { en: { greet: 'hi {name}' } } });
    expect(v.t('greet', { name: hostile })).toBe('hi ');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('cannot format an object'));
    warn.mockRestore();
  });

  // Proved able to fail by leaving it to String(): the page said [object Object] and nobody knew.
  it('says so when an object has no text of its own, and shows any that has', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const v = createVerbaly({
      locale: 'en',
      messages: {
        en: { plain: 'a {v}', later: 'b {v}', own: 'c {v}', named: 'd {v:who}', one: 'e {v:list}' },
      },
      formatters: { who: (user) => (user as { name: string }).name },
    });
    expect(v.t('plain', { v: { a: 1 } as never })).toBe('a [object Object]');
    expect(warn).toHaveBeenLastCalledWith('[verbaly] an object in "plain" renders as plain text');
    v.t('later', { v: Promise.resolve('x') as never });
    expect(warn).toHaveBeenLastCalledWith('[verbaly] an object in "later" renders as plain text');
    expect(warn).toHaveBeenCalledTimes(2);
    expect(v.t('own', { v: new URL('https://a.dev/') as never })).toBe('c https://a.dev/');
    expect(v.t('own', { v: ['x', 'y'] as never })).toBe('c x,y');
    // a formatter of the project takes the object itself, so nothing is wrong there
    expect(v.t('named', { v: { name: 'Ana' } as never })).toBe('d Ana');
    expect(warn).toHaveBeenCalledTimes(2);
    v.t('one', { v: [{}] as never });
    expect(warn).toHaveBeenCalledTimes(3);
    warn.mockRestore();
  });

  // a Symbol is the other value that throws on coercion, and it arrives the same way
  it('covers a symbol too, because the door is the coercion and not the type', () => {
    const v = createVerbaly({ locale: 'en', messages: { en: { m: 'x {v}' } } });
    expect(v.t('m', { v: Symbol('s') as unknown as string })).toBe('x ');
  });
});

describe('a locale Intl cannot read', () => {
  // Proved able to fail by handing Intl the tag as written: t throws a RangeError on pt_BR.
  it('formats pt_BR the way pt-BR formats, and says how it read it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const v = createVerbaly({
      locale: 'pt_BR',
      messages: { pt_BR: { stock: '{n:number}, {c | one: # item | other: # itens}' } },
    });
    const number = new Intl.NumberFormat('pt-BR').format(1234.5);
    expect(v.t('stock', { n: 1234.5, c: 2 } as never)).toBe(`${number}, 2 itens`);
    expect(warn).toHaveBeenCalledWith(
      '[verbaly] "pt_BR" is not a locale tag, so Intl reads it as pt-BR',
    );
    warn.mockRestore();
  });

  it('formats a tag with no sure fix in the default locale instead of throwing out of t', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const v = createVerbaly({ locale: 'xx-!!', messages: { 'xx-!!': { total: '{n:number}' } } });
    expect(v.t('total', { n: 1234.5 } as never)).toBe(new Intl.NumberFormat().format(1234.5));
    expect(warn).toHaveBeenCalledWith(
      '[verbaly] "xx-!!" is not a locale tag, so Intl reads it as its default locale',
    );
    warn.mockRestore();
  });

  // Proved able to fail by warning before a retry succeeds: en-IE gets blamed for the currency.
  it('still names a bad currency as the currency, never as the locale', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    // en-IE is used nowhere else here, so a warn blaming the locale cannot be deduped away
    const v = createVerbaly({
      locale: 'en-IE',
      messages: { 'en-IE': { euro: '{v:currency/EURO}' } },
    });
    expect(v.t('euro', { v: 3 } as never)).toBe('3');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('does not know the currency "EURO"'));
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('is not a locale tag'));
    warn.mockRestore();
  });
});
