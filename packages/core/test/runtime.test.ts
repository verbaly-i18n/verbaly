import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createRuntime,
  createVerbaly,
  flatten,
  formats as everyFormat,
  lateFormats,
  numberFormats,
  sharedCatalog,
  type ResolveInfo,
  type Verbaly,
  type VerbalyOptions,
} from '../src/index';
import type { Formats } from '../src/format';

type Loose = (key: string, params?: unknown, text?: unknown) => string;
const loose = (v: Verbaly): Loose => v.t as unknown as Loose;

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
});

// a page as a build makes it: some formats in its bundle, the rest behind a load
function page(
  messages: Record<string, string>,
  carried: Formats = {},
  options: VerbalyOptions = {},
  load = vi.fn(() => Promise.resolve({ formats: everyFormat })),
) {
  let paints = 0;
  const v: Verbaly = createRuntime(
    { locale: 'en-US', ...options, messages: { 'en-US': messages } },
    lateFormats(carried, load, () => {
      paints += 1;
    }),
  ) as Verbaly;
  return { v, t: loose(v), load, paints: () => paints };
}
const settled = (): Promise<void> => new Promise((done) => setTimeout(done));

describe('a page that carries only the formats its messages use', () => {
  it('writes a number and a Date with no format at all, and asks for nothing', async () => {
    const { t, load } = page({ a: '{n} on {d}', b: '{n | one: # file | other: # files}' });
    const d = new Date(2026, 0, 2);
    expect(t('a', { n: 1234.5, d })).toBe('1,234.5 on 1/2/2026');
    expect(t('b', { n: 1200 })).toBe('1,200 files');
    await settled();
    expect(load).not.toHaveBeenCalled();
  });

  it('never asks for a format it carries', async () => {
    const { t, load } = page({ a: '{n:currency/USD}' }, numberFormats);
    expect(t('a', { n: 5 })).toBe('$5.00');
    await settled();
    expect(load).not.toHaveBeenCalled();
  });

  it('brings the rest once for a text that came later, and repaints with it', async () => {
    const { v, t, load, paints } = page({ a: 'Hi' });
    v.addMessages('en-US', { total: 'Total {n:currency/USD}', day: '{d:date/long}' });
    expect(t('total', { n: 5 })).toBe('Total 5');
    expect(t('day', { d: '2026-01-02' })).toBe('2026-01-02');
    await settled();
    expect(load).toHaveBeenCalledTimes(1);
    expect(paints()).toBe(1);
    expect(t('total', { n: 5 })).toBe('Total $5.00');
    expect(t('day', { d: '2026-01-02' })).toBe('January 2, 2026');
    expect(warn).not.toHaveBeenCalled();
  });

  it('reads a relative time that came later too', async () => {
    const { t } = page({ a: '{n:relative/day}' });
    t('a', { n: 1 });
    await settled();
    expect(t('a', { n: 1 })).toBe('tomorrow');
  });

  it('asks for the dates when a Temporal value comes with no format', async () => {
    const day = Object.assign(Object.create({ [Symbol.toStringTag]: 'Temporal.PlainDate' }), {
      toString: () => '2026-01-02',
    });
    const { t } = page({ a: '{d}' });
    expect(t('a', { d: day })).toBe('2026-01-02');
    await settled();
    expect(t('a', { d: day })).toBe('1/2/2026');
  });

  it('says a name nobody knows at once, without asking for anything', async () => {
    const { t, load } = page({ late_typo: '{n:curency/USD}' });
    expect(t('late_typo', { n: 5 })).toBe('5');
    expect(warn.mock.calls.flat().join()).toContain('is not a format verbaly knows');
    await settled();
    expect(load).not.toHaveBeenCalled();
  });

  it('leaves the value readable and says it once when the rest cannot load', async () => {
    const load = vi.fn(() => Promise.reject(new Error('offline')));
    const { t, paints } = page({ a: '{n:percent}' }, {}, {}, load);
    expect(t('a', { n: 0.5 })).toBe('0.5');
    await settled();
    expect(t('a', { n: 0.5 })).toBe('0.5');
    expect(load).toHaveBeenCalledTimes(1);
    expect(paints()).toBe(0);
    expect(warn.mock.calls.flat().join()).toContain('failed to load the formats');
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('lets a formatter of the project win before and after the rest arrives', async () => {
    const { t, load } = page(
      { a: '{n:currency/USD}', b: '{n:percent}' },
      {},
      { formatters: { currency: () => 'mine' } },
    );
    expect(t('a', { n: 5 })).toBe('mine');
    expect(load).not.toHaveBeenCalled();
    t('b', { n: 1 });
    await settled();
    expect(t('b', { n: 1 })).toBe('100%');
    expect(t('a', { n: 5 })).toBe('mine');
  });

  it('answers every format as createVerbaly does once it has them all', () => {
    const values: [string, unknown][] = [
      ['{v:number}', 1234.5],
      ['{v:integer}', 1234.5],
      ['{v:percent}', 0.25],
      ['{v:currency/EUR}', 9.5],
      ['{v:unit/kilometer}', 3],
      ['{v:date/medium}', '2026-01-02'],
      ['{v:time}', '10:30'],
      ['{v:list/or}', ['a', 'b']],
    ];
    const messages = Object.fromEntries(values.map(([text], i) => [`k${i}`, text]));
    const whole = loose(
      createVerbaly({ locale: 'en-US', messages: { 'en-US': messages } }) as Verbaly,
    );
    const { t, load } = page(messages, everyFormat);
    for (const [i, [, v]] of values.entries())
      expect(t(`k${i}`, { v })).toBe(whole(`k${i}`, { v }));
    expect(load).not.toHaveBeenCalled();
  });
});

describe('a call that carries its text', () => {
  const seen: ResolveInfo[] = [];
  const make = (messages: Record<string, Record<string, string>>, more: VerbalyOptions = {}) =>
    createVerbaly({
      locale: 'es',
      fallback: 'en',
      messages,
      onResolve: (info) => void seen.push(info),
      ...more,
    }) as Verbaly;

  beforeEach(() => {
    seen.length = 0;
  });

  it('shows it where no catalog holds the key, with its values written in', () => {
    const t = loose(make({}));
    expect(t('k', { n: 2, who: 'Ana' }, '{who} has {n | one: # file | other: # files}')).toBe(
      'Ana has 2 files',
    );
    expect(seen.at(-1)).toMatchObject({ status: 'fallback', from: 'en' });
    expect(warn).not.toHaveBeenCalled();
  });

  it('gives way to every catalog of the chain', () => {
    expect(loose(make({ es: { k: 'Hola' } }))('k', 0, 'Hello')).toBe('Hola');
    expect(loose(make({ en: { k: 'Hi there' } }))('k', 0, 'Hello')).toBe('Hi there');
    expect(loose(make({ es: { k: '' } }))('k', 0, 'Hello')).toBe('Hello');
  });

  it('is a hit in the language it is written in', () => {
    const v = make({});
    v.setLocale('en');
    loose(v)('k', 0, 'Hello');
    expect(seen.at(-1)).toMatchObject({ status: 'hit', from: 'en' });
  });

  it('still brings the catalog of a slice that came without the key', async () => {
    const es = vi.fn(() => Promise.resolve({ default: { k: 'Hola' } }));
    const v = make({ es: { other: 'x' } }, { partial: ['es'], loaders: { es } });
    expect(loose(v)('k', 0, 'Hello')).toBe('Hello');
    await settled();
    expect(es).toHaveBeenCalledTimes(1);
    expect(loose(v)('k', 0, 'Hello')).toBe('Hola');
  });

  it('brings it too where the source came in part, as every page of a build has it', async () => {
    const es = vi.fn(() => Promise.resolve({ default: { k: 'Hola', named: 'Con clave' } }));
    const en = vi.fn(() => Promise.resolve({ default: {} }));
    const messages = { es: { other: 'x' }, en: { named: 'By key' } };
    const v = make(messages, { partial: ['en', 'es'], loaders: { es, en } });
    expect(loose(v)('k', 0, 'Hello')).toBe('Hello');
    expect(loose(v)('named')).toBe('By key');
    await settled();
    expect(loose(v)('k', 0, 'Hello')).toBe('Hola');
    expect(loose(v)('named')).toBe('Con clave');
    expect([es.mock.calls.length, en.mock.calls.length]).toEqual([1, 0]);
  });

  it('asks for nothing behind the language that answers', async () => {
    const en = vi.fn(() => Promise.resolve({ default: { k: 'Hello' } }));
    // the source came in part, and the visitor's language whole: the source hides nothing from it
    const v = make({ es: { k: 'Hola' }, en: {} }, { partial: ['en'], loaders: { en } });
    expect(loose(v)('k', 0, 'Hello')).toBe('Hola');
    expect(loose(v)('k')).toBe('Hola');
    await settled();
    expect(en).not.toHaveBeenCalled();
  });

  it('is never the list keys.map(t) hands over', () => {
    const v = make({ en: { a: 'A' } });
    expect(['a', 'nowhere'].map(loose(v) as (key: string) => string)).toEqual(['A', 'nowhere']);
  });
});

describe('a catalog read once', () => {
  it('is handed on as it is, so an instance per request copies nothing', () => {
    // asked for its keys once, when it was read: an instance that copied it would ask again
    let reads = 0;
    const tree = new Proxy({ a: 'A' }, { ownKeys: (it) => (reads++, Reflect.ownKeys(it)) });
    const en = sharedCatalog(tree);
    expect(reads).toBe(1);
    const spy = vi.spyOn(Object, 'entries');
    const v = createVerbaly({ locale: 'en', messages: {} });
    v.addMessages('en', en);
    const read = spy.mock.calls.some(([it]) => it === en);
    spy.mockRestore();
    expect(read).toBe(false);
    expect(loose(v as Verbaly)('a')).toBe('A');
  });

  it('leaves flatten as it was: every call gives a catalog of its own', () => {
    const flat = flatten({ a: 'A' });
    expect(flatten(flat)).not.toBe(flat);
    expect(flatten(sharedCatalog({ a: 'A' }))).toEqual({ a: 'A' });
  });

  it('is never written by an instance that adds to it', async () => {
    const en = sharedCatalog({ a: 'A' });
    const es = sharedCatalog({ a: 'Á' });
    const make = () =>
      createVerbaly({
        locale: 'en',
        messages: { en },
        loaders: { es: () => Promise.resolve({ default: es }) },
      }) as Verbaly;
    const first = make();
    await first.loadLocale('es');
    first.addMessages('en', { a: 'changed', b: 'B' });
    first.addMessages('es', { a: 'cambiada' });
    expect(en).toEqual({ a: 'A' });
    expect(es).toEqual({ a: 'Á' });
    const second = make();
    expect(loose(second)('a')).toBe('A');
    expect(second.has('b')).toBe(false);
  });
});
