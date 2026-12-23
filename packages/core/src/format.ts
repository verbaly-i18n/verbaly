import { dateTimeFormat, listFormat, numberFormat, pluralRules } from './intl';
import type { MessageNode, ParamNode } from './parse';
import type { Formatter, Params } from './types';
import { warnOnce } from './warn';

interface FormatContext {
  locale: string;
  params: Params | undefined;
  formatters: Record<string, Formatter>;
  hashValue?: unknown;
  key?: string;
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
function where(ctx?: FormatContext): string {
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
export function usable(value: unknown, ctx?: FormatContext): unknown {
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
  if (custom) return custom(value, ctx.locale, arg, { param: name, key: ctx.key });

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
  // what a number is gets decided once: Intl prints NaN instead of throwing, and Number(null) is 0
  if (NUMERIC.test(format)) {
    const n = value === null || value === '' ? NaN : Number(value);
    if (Number.isNaN(n)) return degrade(`cannot format ${describe(value)} as a number`);
    if (!isCount(value)) value = n;
  }

  switch (format) {
    case 'number':
      // a style it cannot read still renders the number, and says which style was dropped
      if (arg) warnOnce(`{${name}:${format}}${where(ctx)} does not know the style "${arg}"`);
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
      try {
        return dateTimeFormat(
          locale,
          id,
          arg ? { dateStyle: arg as Intl.DateTimeFormatOptions['dateStyle'] } : undefined,
        ).format(toDate(value));
      } catch {
        return degrade(`cannot format ${describe(value)}${arg ? ` with style "${arg}"` : ''}`);
      }
    case 'time':
      try {
        return dateTimeFormat(locale, id, {
          timeStyle: (arg ?? 'short') as Intl.DateTimeFormatOptions['timeStyle'],
        }).format(toDate(value));
      } catch {
        return degrade(`cannot format ${describe(value)} with style "${arg ?? 'short'}"`);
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

export function autoFormat(value: unknown, locale: string, ctx?: FormatContext): string {
  if (value === null || value === undefined) return '';
  // an invalid Date makes Intl throw and NaN makes it print "NaN": one degradation, one report
  if (Number.isNaN(value instanceof Date ? value.getTime() : value)) {
    warnOnce(`${describe(value)}${where(ctx)} renders as plain text`);
    return String(value);
  }
  if (isCount(value)) return numberFormat(locale).format(value);
  if (value instanceof Date) return dateTimeFormat(locale).format(value);
  const text = String(value);
  // an element, a promise or any object with no text of its own: nobody meant to show that
  if (typeof value === 'object' && /^\[object /.test(text))
    warnOnce(`${describe(value)}${where(ctx)} renders as plain text`);
  return text;
}

function toDate(value: unknown): Date {
  return value instanceof Date ? value : new Date(value as string | number);
}
