import { dateTimeFormat, listFormat, numberFormat, pluralRules } from './intl';
import type { MessageNode, ParamNode } from './parse';
import type { Formatter, Params } from './types';
import { warnOnce } from './warn';

// what a value outside a message has too: a tagged template names no key
interface Place {
  key?: string;
  timeZone?: string;
}

interface FormatContext extends Place {
  locale: string;
  params: Params | undefined;
  formatters: Record<string, Formatter>;
  hashValue?: unknown;
}

export function formatNodes(nodes: MessageNode[], ctx: FormatContext): string {
  let out = '';
  for (const node of nodes) {
    if (node.kind === 'text') out += node.value;
    else if (node.kind === 'hash') out += autoFormat(ctx.hashValue, ctx.locale, ctx);
    else out += formatParam(node, ctx);
  }
  return out;
}

// every warn names its message: keying on the param alone silenced the second message with the gap
function where(ctx?: Place): string {
  return ctx?.key ? ` in "${ctx.key}"` : '';
}

function formatParam(node: ParamNode, ctx: FormatContext): string {
  let value = ctx.params?.[node.name];
  if (value === undefined) {
    warnOnce(`missing param "${node.name}"${where(ctx)}`);
    return `{${node.name}}`;
  }
  // the one door: every path below coerces, so a value that cannot be coerced never gets there
  value = usable(value, ctx);

  if (node.variants) {
    const shifted = node.offset ? Number(value) - node.offset : value;
    const chosen = pickVariant(node.variants, value, ctx.locale, node.ordinal, shifted);
    // the value is left out of the warn on purpose: a counter walking 0..N must not grow the dedupe
    if (!chosen) {
      warnOnce(`no case matched for {${node.name}}${where(ctx)}, add an "other" case`);
      return '';
    }
    return formatNodes(chosen, { ...ctx, hashValue: shifted });
  }
  if (node.format) return applyFormat(value, node, ctx);
  return autoFormat(value, ctx.locale, ctx);
}

// the door a value passes before anything coerces it: a param, or a tagged template's ${…}
export function usable(value: unknown, ctx?: Place): unknown {
  // a date always has text, and writing it out costs more than formatting it
  if (value instanceof Date) return value;
  try {
    // String() and Number() both throw on an object with no callable toString, as a param can be
    if (typeof `${value}` === 'string') return value;
  } catch {
    // the suffix is built here and not by the caller: every param of every call passes this door
    warnOnce(`cannot format ${describe(value)}${where(ctx)}`);
  }
  return '';
}

// the type of the offending value, never the value: the dedupe set must stay bounded
function describe(value: unknown): string {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'an invalid Date' : 'a Date';
  // each is its own name: NaN is typeof number, and "a number as a number" would say nothing
  if (value === null || value === undefined || Number.isNaN(value)) return String(value);
  if (Array.isArray(value)) return 'an array';
  const type = typeof value;
  return type === 'object' ? 'an object' : `a ${type}`;
}

// Intl formats a bigint with every digit, where Number() would round the last ones
function isCount(value: unknown): value is number | bigint {
  return typeof value === 'number' || typeof value === 'bigint';
}

function caseOf(variants: [string, MessageNode[]][], name: string): MessageNode[] | undefined {
  for (const [key, nodes] of variants) if (key === name) return nodes;
  return undefined;
}

function pickVariant(
  variants: [string, MessageNode[]][],
  value: unknown,
  locale: string,
  ordinal: boolean | undefined,
  shifted: unknown,
): MessageNode[] | undefined {
  const raw = String(value);
  return (
    (isCount(value)
      ? (caseOf(variants, `=${raw}`) ??
        // PluralRules throws on a bigint
        caseOf(
          variants,
          pluralRules(locale, ordinal ? 'ordinal' : 'cardinal').select(Number(shifted)),
        ))
      : caseOf(variants, raw)) ?? caseOf(variants, 'other')
  );
}

const NUMERIC = /^(number|integer|percent|currency|unit)$/;

function applyFormat(value: unknown, node: ParamNode, ctx: FormatContext): string {
  const { name, arg } = node;
  const format = node.format!;
  const custom = ctx.formatters[format];
  if (custom)
    return custom(value, ctx.locale, arg, { param: name, key: ctx.key, timeZone: ctx.timeZone });

  const { locale } = ctx;
  // the space stands for no argument, so {d:time} and a wrong {d:time/} never share a formatter
  const id = format + (arg ?? ' ');
  // what arrived, kept because the numeric guard below replaces value with the parsed number
  const raw = value;
  // a format missing its argument degrades like an invalid one: with a warn, never in silence
  const degrade = (problem: string): string => {
    warnOnce(`{${name}:${format}}${where(ctx)} ${problem}`);
    return String(raw);
  };
  const warnStyle = (): void =>
    warnOnce(`{${name}:${format}}${where(ctx)} does not know the style "${arg}"`);
  // what a number is gets decided once: Intl prints NaN instead of throwing, and Number(null) is 0
  if (NUMERIC.test(format)) {
    const n = value === null || value === '' ? NaN : Number(value);
    if (Number.isNaN(n)) return degrade(`cannot format ${describe(value)} as a number`);
    if (!isCount(value)) value = n;
  }

  switch (format) {
    case 'number':
      // a style it cannot read still renders the number, and says which style was dropped
      if (arg) warnStyle();
      return numberFormat(locale).format(value as number);
    case 'integer':
      return numberFormat(locale, id, { maximumFractionDigits: 0 }).format(value as number);
    case 'percent':
      return numberFormat(locale, id, { style: 'percent' }).format(value as number);
    case 'currency':
      if (!arg) return degrade('needs an argument like /USD');
      try {
        return numberFormat(locale, id, { style: 'currency', currency: arg }).format(
          value as number,
        );
      } catch {
        return degrade(`does not know the currency "${arg}"`);
      }
    case 'date':
    case 'time': {
      const text = writeDate(value, locale, ctx, format, arg);
      if (text) return text;
      // a style it cannot read still renders the date, as a number does
      const plain = writeDate(value, locale, ctx, format);
      if (plain) warnStyle();
      return plain ?? degrade(`cannot format ${describe(value)}`);
    }
    case 'list': {
      if (!Array.isArray(value)) return degrade('needs an array');
      const type = arg === 'or' ? 'disjunction' : arg === 'unit' ? 'unit' : 'conjunction';
      return listFormat(locale, type).format(value.map((item) => autoFormat(item, locale, ctx)));
    }
    case 'unit':
      if (!arg) return degrade('needs an argument like /kilometer');
      try {
        return numberFormat(locale, id, { style: 'unit', unit: arg }).format(value as number);
      } catch {
        return degrade(`does not know the unit "${arg}"`);
      }
    // known but not loaded reads nothing like unknown, and the fix is not the reader's to guess
    case 'relative':
      return degrade('is not loaded: the compiler wires it when a catalog message uses it');
    default:
      return degrade('is not a format verbaly knows');
  }
}

export function autoFormat(value: unknown, locale: string, ctx?: Place): string {
  if (value === null || value === undefined) return '';
  // an invalid Date makes Intl throw and NaN makes it print "NaN": one degradation, one report
  if (Number.isNaN(value instanceof Date ? value.getTime() : value)) {
    warnOnce(`${describe(value)}${where(ctx)} renders as plain text`);
    return String(value);
  }
  if (isCount(value)) return numberFormat(locale).format(value);
  if (value instanceof Date) return writeDate(value, locale, ctx, 'date')!;
  const text = String(value);
  if (typeof value === 'object') {
    // Temporal by its tag, which a polyfill writes too: a month or a duration is no date
    const kind = Object.prototype.toString.call(value);
    if (/Temporal\.(?!.*(Month|Dur))/.test(kind))
      return writeDate(value, locale, ctx, /nT/.test(kind) ? 'time' : 'date') ?? text;
    // an element, a promise or any object with no text of its own: nobody meant to show that
    if (/^\[object /.test(text)) warnOnce(`${describe(value)}${where(ctx)} renders as plain text`);
  }
  return text;
}

// a day, a clock, an offset and a zone: the parts an ISO text and a Temporal object write
const ISO = /^(\d{4}-\d\d-\d\d)?[T ]?(\d\d:[\d:.]+)?(Z|[+-][\d:]+)?(?:\[([^=\]]+)])?(\[.*)?$/;

// a date, or its clock, as text: undefined where the value holds none, or the style is unknown
function writeDate(
  value: unknown,
  locale: string,
  ctx: Place | undefined,
  format: string,
  style?: string,
): string | undefined {
  const clock = format === 'time';
  let timeZone = ctx?.timeZone;
  let at = value;
  try {
    if (typeof value !== 'number' && !(value instanceof Date)) {
      const text = String(value);
      const parts = ISO.exec(text);
      if (parts) {
        const [, day, time, offset, own] = parts;
        if (!(clock ? time : day)) return;
        at = Date.parse(
          offset ? text.split('[')[0]! : `${day ?? '1970-01-01'}T${time ?? '00:00'}Z`,
        );
        // with no offset it is what a calendar or a clock shows, the same one for whoever reads it
        timeZone = offset ? (own ?? timeZone) : 'UTC';
        // and these two styles would name a zone it never had
        if (!offset && clock && /^(long|full)$/.test(style!)) style = 'medium';
      } else if (typeof value === 'string') {
        at = Date.parse(text);
        // Date reads it in the zone it names, a month alone in UTC and any other in the device's
        if (!/[A-Z]{3}|:[\d.]+ ?[+-]/.test(text))
          timeZone = /^\d{4}-\d\d$/.test(text) ? 'UTC' : undefined;
      }
    }
    // the instant of a Date, and of the date object of a library: null and a list have none
    at = (at as object | null)?.valueOf();
    if (typeof at !== 'number') return;
    return dateTimeFormat(
      locale,
      format + (style ?? ' ') + (timeZone ?? ''),
      (clock
        ? { timeStyle: style ?? 'short', timeZone }
        : { dateStyle: style, timeZone }) as Intl.DateTimeFormatOptions,
    ).format(at);
  } catch {
    return;
  }
}
