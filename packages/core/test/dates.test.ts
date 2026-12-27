import { afterEach, describe, expect, it, vi } from 'vitest';
import { createVerbaly, relativeFormatter } from '../src/index';
import type { VerbalyOptions } from '../src/index';

const LOCALE = 'en-GB';

// each test takes a key of its own: a warn is said once per message for the whole file
let made = 0;
function paint(message: string, value: unknown, options: VerbalyOptions = {}): string {
  const key = `dates${++made}`;
  const { locale = LOCALE } = options;
  const v = createVerbaly({
    locale: LOCALE,
    ...options,
    messages: { [locale]: { [key]: message } },
  });
  return v.t(key, { d: value });
}

function warned(run: () => void): string {
  const spy = vi.spyOn(console, 'warn').mockImplementation(() => {});
  run();
  const said = spy.mock.calls.flat().join('\n');
  spy.mockRestore();
  return said;
}

// what a Temporal object is from the outside, native or from a polyfill: a tag and an ISO text
function temporal(type: string, text: string, more: object = {}): object {
  return Object.assign(
    Object.create({
      get [Symbol.toStringTag]() {
        return `Temporal.${type}`;
      },
      toString: () => text,
      valueOf() {
        throw new TypeError('Cannot use valueOf');
      },
    }),
    more,
  );
}

// Intl keeps the zone it was built in, so what reads the device's takes a locale of its own
const of = (name: string): VerbalyOptions => ({ locale: `${LOCALE}-x-${name}` });

const zones = ['America/Lima', 'UTC', 'Asia/Tokyo'];
function everywhere(run: () => string): string[] {
  return zones.map((zone) => {
    vi.stubEnv('TZ', zone);
    return run();
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('a text with no zone is read as it is written', () => {
  it('keeps the day of a date with no clock, wherever it is read', () => {
    expect(everywhere(() => paint('{d:date/long}', '2026-12-21'))).toEqual(
      Array(3).fill('21 December 2026'),
    );
  });

  it('keeps the clock too, with a T or a space, and with a zone declared', () => {
    for (const text of ['2026-12-21T01:30', '2026-12-21 01:30:00', '2026-12-21T01:30:00.123456']) {
      for (const timeZone of [undefined, 'America/Lima']) {
        expect(
          everywhere(() => paint('{d:date/long} {d:time}', text, { timeZone })),
          text,
        ).toEqual(Array(3).fill('21 December 2026 01:30'));
      }
    }
  });

  it('writes a clock on its own', () => {
    expect(everywhere(() => paint('{d:time}', '01:30'))).toEqual(Array(3).fill('01:30'));
  });

  it('reads a text Date knows and ISO does not the way it always did', () => {
    vi.stubEnv('TZ', 'America/Lima');
    expect(paint('{d:date/long}', 'Dec 21, 2026', of('text'))).toBe('21 December 2026');
  });
});

describe('what rendered before still does', () => {
  const timeZone = 'America/Lima';

  it('reads the short offset a Postgres timestamptz writes', () => {
    for (const text of ['2026-12-21 01:30:00+00', '2026-12-20 20:30:00-05'])
      expect(paint('{d:date/long} {d:time}', text, { timeZone })).toBe('20 December 2026 20:30');
  });

  // a dayjs or a moment object, or the Date of an iframe: each answers valueOf with its instant
  it('takes the date object of a library, by the instant it holds', () => {
    const at = Date.parse('2026-12-21T01:30:00Z');
    const other = { valueOf: () => at, toString: () => 'Mon, 21 Dec 2026 01:30:00 GMT' };
    expect(paint('{d:date/long} {d:time}', other, { timeZone })).toBe('20 December 2026 20:30');
  });

  it('writes a text only Date can read on the day it says, with a zone declared too', () => {
    // no zone in the text: read and written in the one of the device
    for (const [n, text] of ['Dec 21, 2026', '12/21/2026', '12-21-2026 10:30'].entries())
      for (const [z, zone] of zones.entries()) {
        vi.stubEnv('TZ', zone);
        const options = { ...of(`loose${n}${z}`), timeZone };
        expect(paint('{d:date/long}', text, options), text).toBe('21 December 2026');
      }
    for (const text of ['Mon, 21 Dec 2026 01:30:00 GMT', 'Dec 21, 2026 01:30:00 +0000'])
      expect(paint('{d:date/long}', text, { timeZone }), text).toBe('20 December 2026');
  });

  it('takes a dash after the clock for a zone only where one is written', () => {
    for (const [z, zone] of zones.entries()) {
      vi.stubEnv('TZ', zone);
      const options = { ...of(`dash${z}`), timeZone };
      expect(paint('{d:date/long}', '10:30 12-21-2026', options)).toBe('21 December 2026');
    }
    const text = 'Dec 21, 2026 01:30:00.5 +0000';
    expect(paint('{d:date/long}', text, { timeZone })).toBe('20 December 2026');
  });

  // a value can be what a visitor typed: reading it back from every colon took seconds
  it('reads a long text that is no date in no time', () => {
    for (const piece of [':', ':1', '[', '2026-12-21T01:'])
      for (const message of ['{d:date}', '{d}']) {
        const start = performance.now();
        warned(() => paint(message, piece.repeat(200_000)));
        expect(performance.now() - start, piece).toBeLessThan(1000);
      }
  });

  it('keeps the month of a text that has no day', () => {
    expect(everywhere(() => paint('{d:date/long}', '2026-12', { timeZone }))).toEqual(
      Array(3).fill('1 December 2026'),
    );
  });
});

describe('a time that names no zone', () => {
  it('is never given one, whatever the style', () => {
    for (const d of ['2026-12-21T09:30', '09:30', temporal('PlainTime', '09:30:00')]) {
      for (const style of ['long', 'full'])
        expect(paint(`{d:time/${style}}`, d, { timeZone: 'America/Lima' })).toBe('09:30:00');
    }
    // an instant asked for in UTC does say it, before and after
    const instant = '2026-12-21T09:30:00Z';
    expect(paint('{d:time/long}', instant, { timeZone: 'UTC' })).toBe('09:30:00 UTC');
    expect(paint('{d:time/long}', '09:30')).toBe('09:30:00');
  });

  it('is what the text says when a zone comes with no offset', () => {
    const d = '2026-12-21T01:30[America/Lima]';
    expect(paint('{d:date/long} {d:time}', d)).toBe('21 December 2026 01:30');
  });
});

describe('timeZone', () => {
  const instant = '2026-12-21T01:30:00Z';
  const forms = [instant, '2026-12-21T02:30:00+01:00', new Date(instant), Date.parse(instant)];

  it('writes an instant in the zone declared, on every machine', () => {
    for (const value of forms) {
      expect(
        everywhere(() => paint('{d:date/long} {d:time}', value, { timeZone: 'America/Lima' })),
      ).toEqual(Array(3).fill('20 December 2026 20:30'));
    }
  });

  it('reaches a date with no format, one in a list and one in a tagged template', () => {
    vi.stubEnv('TZ', 'Asia/Tokyo');
    const d = new Date(instant);
    expect(paint('{d}', d, { timeZone: 'America/Lima' })).toBe('20/12/2026');
    expect(paint('{d:list}', [d], { timeZone: 'America/Lima' })).toBe('20/12/2026');
    const { t } = createVerbaly({ locale: LOCALE, timeZone: 'America/Lima' });
    expect(t`On ${d}`).toBe('On 20/12/2026');
    expect(t.id('k')`On ${d}`).toBe('On 20/12/2026');
  });

  it('keeps two instances in two zones apart', () => {
    const lima = createVerbaly({
      locale: LOCALE,
      timeZone: 'America/Lima',
      messages: { [LOCALE]: { m: '{d:time}' } },
    });
    const tokyo = createVerbaly({
      locale: LOCALE,
      timeZone: 'Asia/Tokyo',
      messages: { [LOCALE]: { m: '{d:time}' } },
    });
    const d = new Date(instant);
    expect([lima, tokyo, lima].map((v) => v.t('m', { d }))).toEqual(['20:30', '10:30', '20:30']);
  });

  it('with none, a date is written in the zone of the device, as before', () => {
    let n = 0;
    expect(everywhere(() => paint('{d:time}', new Date(instant), of(`none${n++}`)))).toEqual([
      '20:30',
      '01:30',
      '10:30',
    ]);
  });

  it('names a zone that does not exist, and goes on with the one of the device', () => {
    vi.stubEnv('TZ', 'UTC');
    let text = '';
    const said = warned(() => {
      text = paint('{d:time}', new Date(instant), { ...of('wrong'), timeZone: 'Lima' });
    });
    expect(text).toBe('01:30');
    expect(said).toContain('timeZone is not a zone');
    // a zone can come from a visitor's cookie, and what was said is kept for the life of the server
    expect(said).not.toContain('Lima"');
    const again = warned(() => {
      for (const timeZone of ['x', 'y', 'z']) createVerbaly({ timeZone });
    });
    expect(again).toBe('');
  });

  it('is told to a formatter of the project', () => {
    const date = vi.fn(() => 'mine');
    paint('{d:date}', 1, { timeZone: 'America/Lima', formatters: { date } });
    expect(date).toHaveBeenCalledWith(
      1,
      LOCALE,
      undefined,
      expect.objectContaining({ timeZone: 'America/Lima' }),
    );
  });
});

describe('Temporal, native or from a polyfill', () => {
  const day = temporal('PlainDate', '2026-12-21');
  const both = temporal('PlainDateTime', '2026-12-21T01:30:00');
  const clock = temporal('PlainTime', '01:30:00');
  const instant = temporal('Instant', '2026-12-21T01:30:00.123456789Z', {
    epochMilliseconds: Date.parse('2026-12-21T01:30:00Z'),
  });
  const zoned = temporal('ZonedDateTime', '2026-12-21T01:30:00+01:00[Europe/Madrid]', {
    epochMilliseconds: Date.parse('2026-12-21T00:30:00Z'),
  });
  const timeZone = 'America/Lima';

  it('writes each one with the date or the time it holds', () => {
    const dates: [object, string][] = [
      [day, '21 December 2026'],
      [both, '21 December 2026'],
      [instant, '20 December 2026'],
      // it carries its own zone, and that one wins
      [zoned, '21 December 2026'],
    ];
    for (const [d, expected] of dates) {
      expect(everywhere(() => paint('{d:date/long}', d, { timeZone }))).toEqual(
        Array(3).fill(expected),
      );
    }
    const times: [object, string][] = [
      [both, '01:30'],
      [clock, '01:30'],
      [instant, '20:30'],
      [zoned, '01:30'],
    ];
    for (const [d, expected] of times) {
      expect(everywhere(() => paint('{d:time}', d, { timeZone }))).toEqual(Array(3).fill(expected));
    }
  });

  it('writes it with no format, as a Date is', () => {
    const plain: [object, string][] = [
      [day, '21/12/2026'],
      [both, '21/12/2026'],
      [clock, '01:30'],
      [instant, '20/12/2026'],
      [zoned, '21/12/2026'],
    ];
    for (const [d, expected] of plain) expect(paint('{d}', d, { timeZone })).toBe(expected);
  });

  it('reads the day of another calendar, whose text names it', () => {
    const hebrew = temporal('PlainDate', '2026-12-21[u-ca=hebrew]');
    expect(paint('{d:date/long}', hebrew)).toBe('21 December 2026');
  });

  it('shows the ones that are no date as they write themselves, and says so when asked for one', () => {
    for (const [type, text] of [
      ['PlainYearMonth', '2026-12'],
      ['PlainMonthDay', '12-21'],
      ['Duration', 'P1D'],
    ] as const) {
      expect(paint('{d}', temporal(type, text))).toBe(text);
      const said = warned(() => expect(paint('{d:date}', temporal(type, text))).toBe(text));
      expect(said, type).toContain('cannot format');
    }
  });

  it('counts from now in relative time, where it is an instant', () => {
    const now = Date.now();
    const at = temporal('Instant', 'x', { epochMilliseconds: now - 2 * 3600 * 1000 });
    const formatters = { relative: relativeFormatter };
    expect(paint('{d:relative}', at, { formatters })).toBe('2 hours ago');
    const said = warned(() => paint('{d:relative}', day, { formatters }));
    expect(said).toContain('needs a number or a Date');
  });
});

describe('a date that is not there', () => {
  it('is never 1970', () => {
    for (const value of [null, true, false, {}, []]) {
      for (const message of ['{d:date}', '{d:time}']) {
        let text = '';
        const said = warned(() => (text = paint(message, value)));
        expect(text, message).toBe(String(value));
        expect(said, message).toContain('cannot format');
      }
    }
  });

  it('a day has no time and a clock has no day, so neither is made up', () => {
    expect(warned(() => expect(paint('{d:time}', '2026-12-21')).toBe('2026-12-21'))).toContain(
      'cannot format a string',
    );
    expect(warned(() => expect(paint('{d:date}', '01:30')).toBe('01:30'))).toContain(
      'cannot format a string',
    );
  });

  it('a text that only looks like a date degrades', () => {
    for (const text of ['', '2026-13-45', '2026-12-21T99:99', 'soon']) {
      const said = warned(() => expect(paint('{d:date}', text)).toBe(text));
      expect(said, text).toContain('cannot format a string');
    }
  });
});

describe('a style nobody knows', () => {
  it('still writes the date, as a number does, and names the style', () => {
    const d = new Date('2026-12-21T12:00:00Z');
    let text = '';
    expect(warned(() => (text = paint('{d:date/yMMMd}', d, { timeZone: 'UTC' })))).toContain(
      'does not know the style "yMMMd"',
    );
    expect(text).toBe('21/12/2026');
    warned(() => (text = paint('{d:time/HHmm}', d, { timeZone: 'UTC' })));
    expect(text).toBe('12:00');
  });
});
