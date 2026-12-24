import { parse, parseIcu, type MessageNode, type ParamNode } from 'verbaly';

// a line of the editor: the text of one form, and the numbers a language says it with
export interface Form {
  key: string;
  // the numbers, as the language writes them
  label: string;
  // one of them, to show what a visitor reads
  sample: number;
  text: string;
}

export interface Plural {
  // the value that is counted
  name: string;
  // the words around the block, and the space that sets each apart from it
  before: string;
  after: string;
  gaps: readonly [string, string];
  forms: Form[];
}

// a message cut where its one block is: the parts nobody edits are kept as they were written
interface Cut {
  name: string;
  before: string;
  head: string;
  bodies: [string, string][];
  after: string;
  icu: boolean;
}

const PROBE = [...Array(201).keys(), 1_000_000];
const EXACT = /^=(\d+)$/;
const CATEGORY = /^(?:zero|one|two|few|many|other)$/;
const ORDER = ['zero', 'one', 'two', 'few', 'many', 'other'];
const ICU_HEAD = /\{\s*(\w+)\s*,\s*plural\s*,/;

const withForms = (node: MessageNode): node is ParamNode =>
  node.kind === 'param' && !!node.variants?.length;

// one plural and nothing inside another block: anything else is read as the code it is
function theBlock(message: string): ParamNode | undefined {
  let nodes: MessageNode[];
  try {
    nodes = parse(message, parseIcu);
  } catch {
    return;
  }
  const blocks = nodes.filter(withForms);
  const [block] = blocks;
  if (blocks.length !== 1 || !block || block.ordinal || block.offset) return;
  const keys = block.variants!.map(([key]) => key);
  const known = keys.every((key) => CATEGORY.test(key) || EXACT.test(key));
  const nested = block.variants!.some(([, body]) => body.some(withForms));
  return known && keys.includes('other') && !nested ? block : undefined;
}

// where the brace opened at `from` closes; -1 when it never does
function closeOf(text: string, from: number): number {
  let depth = 0;
  for (let i = from; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}' && --depth === 0) return i;
  }
  return -1;
}

function icuCut(message: string, name: string): Cut | undefined {
  const found = ICU_HEAD.exec(message);
  if (!found || found[1] !== name) return;
  const bodies: Cut['bodies'] = [];
  let at = found.index + found[0].length;
  for (;;) {
    const next = /^\s*(=?\w+)\s*(?=\{)/.exec(message.slice(at));
    if (!next) break;
    const open = at + next[0].length;
    const close = closeOf(message, open);
    if (close < 0) return;
    bodies.push([next[1]!, message.slice(open + 1, close)]);
    at = close + 1;
  }
  const end = message.indexOf('}', at);
  const before = message.slice(0, found.index);
  return { name, before, head: found[0], bodies, after: message.slice(end + 1), icu: true };
}

function nativeCut(message: string, name: string): Cut | undefined {
  const from = message.search(new RegExp(`\\{\\s*${name}\\s*(?::[^{}|]*)?\\|`));
  const close = from < 0 ? -1 : closeOf(message, from);
  if (close < 0) return;
  const inner = message.slice(from + 1, close);
  // a bar inside a value of a form is not one between two forms, and neither is a double one
  const parts: string[] = [''];
  let depth = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    if (ch === '|' && inner[i + 1] === '|') parts[parts.length - 1] += inner[i++]! + ch;
    else if (ch === '|' && !depth) parts.push('');
    else parts[parts.length - 1] += ch;
  }
  const [head = '', ...rest] = parts;
  const bodies = rest.map((part): [string, string] => {
    const colon = part.indexOf(':');
    return [part.slice(0, colon).trim(), part.slice(colon + 1).trim()];
  });
  const before = message.slice(0, from);
  return {
    name,
    before,
    head: `{${head.trimEnd()}`,
    bodies,
    after: message.slice(close + 1),
    icu: false,
  };
}

// an escaped brace or a quoted one is for the code: the cut counts braces and nothing else
const ESCAPED = /\{\{|\}\}(?!\s*$)|'[{}#]/;

function cutOf(message: string): Cut | undefined {
  const block = theBlock(message);
  if (!block) return;
  const icu = ICU_HEAD.test(message);
  if (icu ? /'[{}#]/.test(message) : ESCAPED.test(message)) return;
  const cut = icu ? icuCut(message, block.name) : nativeCut(message, block.name);
  // what the runtime reads is the judge: a cut that found other forms is no cut
  const same = cut?.bodies.length === block.variants!.length;
  return same && cut.bodies.every(([key], i) => key === block.variants![i]![0]) ? cut : undefined;
}

function rulesOf(locale: string): Intl.PluralRules | undefined {
  try {
    return new Intl.PluralRules(locale.replaceAll('_', '-'));
  } catch {
    return undefined;
  }
}

// the numbers of each form, asked of the browser: 0 is singular in Portuguese, plural in Spanish
function numbersOf(rules: Intl.PluralRules, taken: ReadonlySet<number>): Map<string, number[]> {
  const out = new Map<string, number[]>();
  for (const n of PROBE) {
    if (taken.has(n)) continue;
    const key = rules.select(n);
    out.set(key, [...(out.get(key) ?? []), n]);
  }
  // in some languages only a fraction is said with this one, and every message has it
  if (!out.has('other')) out.set('other', [1.5]);
  return out;
}

const place = (key: string) => {
  const exact = EXACT.exec(key);
  return exact ? Number(exact[1]) - 1e6 : ORDER.indexOf(key);
};

// The lines of a message that is one plural, or nothing where it has to be edited as code.
export function pluralOf(message: string, locale: string): Plural | undefined {
  const cut = cutOf(message);
  const rules = cut && rulesOf(locale);
  if (!cut || !rules) return;
  const texts = new Map(cut.bodies);
  const exact = [...texts.keys()].flatMap((key) => Number(EXACT.exec(key)?.[1] ?? NaN));
  const numbers = numbersOf(rules, new Set(exact));
  const digits = new Intl.NumberFormat(locale.replaceAll('_', '-'));
  // a form only a million reaches is not asked for, and one already written is not hidden
  const asked = [...numbers].filter(([, ns]) => ns[0] !== 1_000_000).map(([key]) => key);
  const keys = [...new Set([...texts.keys(), ...asked])].sort((a, b) => place(a) - place(b));
  const forms = keys.map((key): Form => {
    const own = EXACT.exec(key);
    const ns = own ? [Number(own[1])] : (numbers.get(key) ?? []);
    const shown = ns.slice(0, 3).map((n) => digits.format(n));
    const label = shown.length ? shown.join(', ') + (ns.length > 3 ? '…' : '') : key;
    return { key, label, sample: ns.find((n) => n > 0) ?? ns[0] ?? 0, text: texts.get(key) ?? '' };
  });
  const gaps = [/\s*$/.exec(cut.before)![0], /^\s*/.exec(cut.after)![0]] as const;
  const [before, after] = [cut.before.trimEnd(), cut.after.trimStart()];
  return { name: cut.name, before, after, gaps, forms };
}

// nobody sees the space at the end of a field, so losing it there does not join two words
function around({ before, after, gaps }: Plural): [string, string] {
  const [left, right] = gaps;
  return [
    before.trim() && left ? before.trimEnd() + left : before,
    after.trim() && right ? right + after.trimStart() : after,
  ];
}

// the same words, none of them: the lines of a translation nobody has written yet
export const emptyPlural = (plural: Plural): Plural => ({
  ...plural,
  before: '',
  after: '',
  forms: plural.forms.map((form) => ({ ...form, text: '' })),
});

// The same message with other words. A form left empty is not written, and with none, nothing is.
export function writePlural(message: string, next: Plural): string {
  const cut = cutOf(message);
  if (!cut) return message;
  const written = next.forms.filter(({ text }) => text.trim());
  if (!written.length) return '';
  const [before, after] = around(next);
  const was = new Map(cut.bodies);
  const same =
    before === cut.before &&
    after === cut.after &&
    written.length === was.size &&
    written.every(({ key, text }) => was.get(key) === text);
  if (same) return message;
  const bodies = written.map(({ key, text }) =>
    cut.icu ? ` ${key} {${text}}` : ` | ${key}: ${text.trim()}`,
  );
  return `${before}${cut.head}${bodies.join('')}}${after}`;
}

// `last`: the form the empty ones read is empty too. `brace`: one typed alone ends a form early
export type Slip = 'last' | 'brace';

export function slipOf(message: string, next: Plural, locale: string): Slip | undefined {
  if (!message) return;
  if (!next.forms.some(({ key, text }) => key === 'other' && text.trim())) return 'last';
  const back = pluralOf(message, locale);
  const words = (plural: Plural) =>
    plural.forms.flatMap(({ key, text }) => (text.trim() ? [`${key} ${text.trim()}`] : []));
  return back && String(words(back)) === String(words(next)) ? undefined : 'brace';
}

// what a visitor reads with the number of this form in it
export function readForm(plural: Plural, form: Form, locale: string): string {
  const n = new Intl.NumberFormat(locale.replaceAll('_', '-')).format(form.sample);
  const [before, after] = around(plural);
  return `${before}${form.text.replaceAll('#', n)}${after}`;
}
