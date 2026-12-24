import { parse, parseIcu, parseTags, RICH_TAGS, type MessageNode } from 'verbaly';
import { preview } from './validate';

// how a tag looks to the visitor: a tag Verbaly does not render itself is a link or a component
export type Tone = 'bold' | 'code' | 'link' | 'plain';

const TONES: Record<string, Tone> = { strong: 'bold', b: 'bold', code: 'code', kbd: 'code' };

function toneOf(tag: string): Tone {
  const name = tag.toLowerCase();
  return TONES[name] ?? (RICH_TAGS.includes(name) ? 'plain' : 'link');
}

// what a message is made of for a reader: its words, the values it gets and the marks around them
export interface Bit {
  t: 'text' | 'slot' | 'rich' | 'or' | 'hit';
  v: string;
  // the tags around a rich bit, outermost first
  tones?: Tone[];
}

const TAG = /(<\/?[a-zA-Z][\w-]*\s*\/?>)/;
const NAME = /^<\/?([a-zA-Z][\w-]*)/;
const CLOSES = /^<\//;
const WHOLE = /^<(?:br|wbr)\b|\/>$/;

// the tags a reader is inside of: one opens, and the last one of its name closes
class Open {
  #names: string[] = [];

  get depth(): number {
    return this.#names.length;
  }

  tones(): Tone[] {
    return [...new Set(this.#names.map(toneOf))];
  }

  // false for what is not a tag that opens or closes, so the caller says it as text
  take(part: string): boolean {
    if (!TAG.test(part) || part.split(TAG).filter(Boolean).length !== 1) return false;
    if (WHOLE.test(part)) return true;
    const name = NAME.exec(part)![1]!;
    if (!CLOSES.test(part)) this.#names.push(name);
    else {
      const at = this.#names.lastIndexOf(name);
      this.#names.splice(at < 0 ? -1 : at, 1);
    }
    return true;
  }
}

// a form inside a plural, flat: a slot in there is named in braces and the count stays a #
function flat(nodes: MessageNode[]): string {
  return nodes
    .map((node) => {
      if (node.kind === 'text') return node.value;
      return node.kind === 'hash' ? '#' : `{${node.name}}`;
    })
    .join('')
    .trim();
}

// the count already stands in front as a slot, so forms that all start with it do not repeat it
function forms(variants: [string, MessageNode[]][]): string[] {
  const all = variants.map(([, nodes]) => flat(nodes));
  return all.every((form) => form.startsWith('# ')) ? all.map((form) => form.slice(2)) : all;
}

const count = (text: string, brace: string) => text.split(brace).length - 1;

function nodesOf(message: string): MessageNode[] {
  // a block left open reads as half a message: what somebody has to fix is what they wrote
  if (count(message, '{') !== count(message, '}')) return [{ kind: 'text', value: message }];
  try {
    return parse(message, parseIcu);
  } catch {
    // a message the runtime cannot read is shown as it was written
    return [{ kind: 'text', value: message }];
  }
}

// `quoted` is the evidence a reason names ("24"), underlined where it is in the text
export function bitsOf(message: string, quoted: readonly string[] = []): Bit[] {
  const out: Bit[] = [];
  const open = new Open();
  const say = (value: string) => {
    const hit = open.depth ? undefined : quoted.find((word) => placeOf(value, word) >= 0);
    if (hit === undefined) {
      out.push(open.depth ? { t: 'rich', v: value, tones: open.tones() } : { t: 'text', v: value });
      return;
    }
    const at = placeOf(value, hit);
    if (at) out.push({ t: 'text', v: value.slice(0, at) });
    out.push({ t: 'hit', v: hit });
    if (at + hit.length < value.length) out.push({ t: 'text', v: value.slice(at + hit.length) });
  };
  for (const node of nodesOf(message)) {
    if (node.kind === 'hash') say('#');
    else if (node.kind === 'param') {
      out.push({ t: 'slot', v: node.name });
      forms(node.variants ?? []).forEach((form, i) => {
        out.push(i ? { t: 'or', v: '/' } : { t: 'text', v: ' ' }, { t: 'text', v: form });
      });
    } else {
      for (const part of node.value.split(TAG)) {
        if (part && !open.take(part)) say(part);
      }
    }
  }
  return out;
}

const SAID = /"([^"]{1,24})"/g;
const SOURCE_SAID = /\bthe source (?!text)[^",]*"([^"]{1,24})"/gi;

// what a reason quotes of each side: `the source says "42", this one says "24"` names the two
export function quotedIn(reason: string): { source: string[]; here: string[] } {
  const all = (shape: RegExp) => [...reason.matchAll(shape)].map((match) => match[1]!);
  const source = all(SOURCE_SAID);
  return { source, here: all(SAID).filter((word) => !source.includes(word)) };
}

// a 4 is not in 24: a number is found whole, and anything else wherever it is
function placeOf(text: string, word: string): number {
  if (!/^\d+$/.test(word)) return text.indexOf(word);
  return text.search(new RegExp(`(?<!\\d)${word}(?!\\d)`));
}

function tagNames(message: string): string[] {
  const names: string[] = [];
  const walk = (nodes: ReturnType<typeof parseTags>) => {
    for (const node of nodes) {
      if (typeof node === 'string') continue;
      names.push(node.name);
      walk(node.children);
    }
  };
  walk(parseTags(message));
  return names;
}

// what the translation dropped, so the row can show the hole before anybody opens it
export function lostIn(source: string, translated: string): string[] {
  const params = preview(source, translated)
    .params.filter((param) => param.inSource && !param.inTarget)
    .map((param) => param.name);
  const left = tagNames(translated);
  const tags = tagNames(source).filter((name) => {
    const at = left.indexOf(name);
    if (at < 0) return true;
    left.splice(at, 1);
    return false;
  });
  return [...params, ...new Set(tags.map((name) => `<${name}>`))];
}

export interface Part {
  t: 'same' | 'gone' | 'new';
  v: string;
}

const ATOM = /(\{[^{}]*\}|<\/?[a-zA-Z][\w-]*\s*\/?>)/;
// a value with an optional format, the one kind of brace a change shows as a slot
const SLOT = /^\{\s*([A-Za-z_$][\w$]*)\s*(?:[:,][^{}]*)?\}$/;

// words as the language cuts them: Japanese has no spaces, and a full stop is not part of a word
function words(text: string, locale: string): string[] {
  let cut: (part: string) => string[];
  try {
    const segmenter = new Intl.Segmenter(locale, { granularity: 'word' });
    cut = (part) => [...segmenter.segment(part)].map((piece) => piece.segment);
  } catch {
    cut = (part) => part.split(/(\s+)/);
  }
  return text.split(ATOM).flatMap((part) => (ATOM.test(part) ? [part] : cut(part)));
}

const LIMIT = 90_000;

// Word by word, so a 30 that became a 60 is the only thing that stands out.
export function diff(before: string, now: string, locale: string): Part[] {
  const a = words(before, locale).filter(Boolean);
  const b = words(now, locale).filter(Boolean);
  // two pages of text: comparing every pair would freeze the list to show a wall of marks
  if (a.length * b.length > LIMIT) {
    return [
      { t: 'gone', v: before },
      { t: 'new', v: now },
    ];
  }
  const common = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i]![j] =
        a[i] === b[j]
          ? common[i + 1]![j + 1]! + 1
          : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }
  const out: Part[] = [];
  const push = (t: Part['t'], v: string) => {
    const last = out.at(-1);
    if (last?.t === t) last.v += v;
    else if (v) out.push({ t, v });
  };
  // what left and what came since the last word both have: all of one, and then all of the other
  let gone = '';
  let fresh = '';
  const flush = () => {
    // a mark covers words, never the space around them
    push('same', /^\s*/.exec(fresh || gone)![0]);
    push('gone', gone.trim());
    push('new', fresh.trim());
    if ((fresh || gone).trim()) push('same', /\s*$/.exec(fresh || gone)![0]);
    gone = '';
    fresh = '';
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      // a lone space between two changed words changed with them: one mark, and not two chips
      if (!a[i]!.trim() && gone && fresh && a[i + 1] !== b[j + 1]) {
        gone += a[i++]!;
        fresh += b[j++]!;
        continue;
      }
      flush();
      push('same', a[i++]!);
      j++;
    } else if (j >= b.length || (i < a.length && common[i + 1]![j]! >= common[i]![j + 1]!)) {
      gone += a[i++]!;
    } else fresh += b[j++]!;
  }
  flush();
  return out;
}

// Drawn as the list draws a message: a tag that left opens nothing now, so each side has its own.
function partBits(parts: readonly Part[]): { t: Part['t']; bits: Bit[] }[] {
  const old = new Open();
  const now = new Open();
  return parts.map(({ t, v }) => {
    const bits: Bit[] = [];
    const open = t === 'gone' ? old : now;
    for (const piece of v.split(ATOM)) {
      if (!piece) continue;
      if (t === 'same') old.take(piece);
      if (open.take(piece)) continue;
      const slot = SLOT.exec(piece);
      if (slot) bits.push({ t: 'slot', v: slot[1]! });
      else {
        const last = bits.at(-1);
        const tones = open.depth ? open.tones() : undefined;
        // a word and the space after it are one bit, not two chips
        if (last && last.t !== 'slot' && String(last.tones) === String(tones)) last.v += piece;
        else bits.push(tones ? { t: 'rich', v: piece, tones } : { t: 'text', v: piece });
      }
    }
    // only a tag came or left: its name is what changed, and its end says nothing more
    const tag = t !== 'same' && !bits.length && /^<[a-zA-Z][\w-]*/.exec(v);
    if (tag) bits.push({ t: 'slot', v: `${tag[0]}>` });
    return { t, bits };
  });
}

const hasForms = (message: string) =>
  nodesOf(message).some((node) => node.kind === 'param' && node.variants?.length);

// Before and now in one line. A plural changes whole: word by word it would show its code.
export function changeBits(
  before: string,
  now: string,
  locale: string,
  quoted?: readonly string[],
): { t: Part['t']; bits: Bit[] }[] {
  if (!before) return [{ t: 'same', bits: bitsOf(now, quoted) }];
  if (now && !hasForms(before) && !hasForms(now)) {
    return partBits(diff(before, now, locale)).filter(({ bits }) => bits.length);
  }
  const gone = { t: 'gone' as const, bits: bitsOf(before) };
  return now ? [gone, { t: 'new', bits: bitsOf(now) }] : [gone];
}

// the languages that write words with no space between them
const UNSPACED = new Set(['ja', 'zh', 'yue', 'th', 'lo', 'km', 'my', 'bo']);

// A slot goes where the cursor is, and takes the space before it that the language uses.
export function withSlot(
  text: string,
  start: number,
  end: number,
  name: string,
  locale: string,
): { text: string; at: number } {
  const before = text.slice(0, start);
  const spaced = !UNSPACED.has(locale.split('-')[0]!.toLowerCase());
  const gap = spaced && before && !/\s$/.test(before) ? ' ' : '';
  const slot = `${gap}{${name}}`;
  return { text: `${before}${slot}${text.slice(end)}`, at: start + slot.length };
}
