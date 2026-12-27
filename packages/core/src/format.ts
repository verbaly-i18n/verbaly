import { dateTimeFormat, numberFormat, pluralRules } from './intl';
import type { MessageNode, ParamNode } from './parse';
import type { Formatter, Params } from './types';
import { warnOnce } from './warn';

// how a named format writes its value: a group of them is a file of its own, and ships on its own
export type Format = (value: unknown, node: ParamNode, ctx: Place) => string;
export type Formats = Record<string, Format>;

// what a value outside a message has too: a tagged template names no key
export interface Place {
  locale: string;
  formats: Formats;
  timeZone?: string;
  key?: string;
}

interface FormatContext extends Place {
  params: Params | undefined;
  formatters: Record<string, Formatter>;
  hashValue?: unknown;
}

export function formatNodes(nodes: MessageNode[], ctx: FormatContext): string {
  let out = '';
  for (const node of nodes) {
    if (node.kind === 'text') out += node.value;
    else if (node.kind === 'hash') out += autoFormat(ctx.hashValue, ctx);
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
  return autoFormat(value, ctx);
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
export function describe(value: unknown): string {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? 'an invalid Date' : 'a Date';
  // each is its own name: NaN is typeof number, and "a number as a number" would say nothing
  if (value === null || value === undefined || Number.isNaN(value)) return String(value);
  if (Array.isArray(value)) return 'an array';
  return typeof value === 'object' ? 'an object' : `a ${typeof value}`;
}

// Intl formats a bigint with every digit, where Number() would round the last ones
export function isCount(value: unknown): value is number | bigint {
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
          pluralRules(locale, ordinal ? 'o' : '', () => ({
            type: ordinal ? 'ordinal' : 'cardinal',
          })).select(Number(shifted)),
        ))
      : caseOf(variants, raw)) ?? caseOf(variants, 'other')
  );
}

// a format that cannot write its value degrades to plain text: with a warn, never in silence
export function degrade(value: unknown, node: ParamNode, ctx: Place, problem: string): string {
  warnOnce(`{${node.name}:${node.format}}${where(ctx)} ${problem}`);
  return String(value);
}

// a style it cannot read still renders the value, and says which style was dropped
export function warnStyle(node: ParamNode, ctx: Place): void {
  degrade('', node, ctx, `does not know the style "${node.arg}"`);
}

function applyFormat(value: unknown, node: ParamNode, ctx: FormatContext): string {
  const { name, arg } = node;
  const format = node.format!;
  const { locale, key, timeZone } = ctx;
  const custom = ctx.formatters[format];
  if (custom) return custom(value, locale, arg, { param: name, key, timeZone });
  const named = ctx.formats[format];
  if (named) return named(value, node, ctx);
  return degrade(
    value,
    node,
    ctx,
    // known but not loaded reads nothing like unknown, and the fix is not the reader's to guess
    format === 'relative'
      ? 'is not loaded: pass relativeFormatter in formatters'
      : 'is not a format verbaly knows',
  );
}

export function autoFormat(value: unknown, ctx: Place): string {
  // most values are text already
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return '';
  // an invalid Date makes Intl throw and NaN makes it print "NaN": one degradation, one report
  if (Number.isNaN(value instanceof Date ? value.getTime() : value)) {
    warnOnce(`${describe(value)}${where(ctx)} renders as plain text`);
    return String(value);
  }
  if (isCount(value)) return numberFormat(ctx.locale).format(value);
  // the name dates.ts gives this same date, so the two share one formatter
  if (value instanceof Date) {
    const { timeZone } = ctx;
    return dateTimeFormat(ctx.locale, 'date ' + (timeZone ?? ''), () => ({ timeZone })).format(
      value,
    );
  }
  const text = String(value);
  // Temporal by its tag, which a polyfill writes too: a month or a duration is no date
  const kind = Object.prototype.toString.call(value);
  if (/Temporal\.(?!.*(Month|Dur))/.test(kind)) {
    const format = /nT/.test(kind) ? 'time' : 'date';
    return ctx.formats[format]!(value, { name: '', format } as ParamNode, ctx);
  }
  // an element, a promise or any object with no text of its own: nobody meant to show that
  if (/^\[object /.test(text)) warnOnce(`${describe(value)}${where(ctx)} renders as plain text`);
  return text;
}
