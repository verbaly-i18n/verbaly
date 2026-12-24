import { isOutdated, type Cell, type Panel, type Row } from './model';
import { whyOf } from './words';

// What a text asks of you, worst first: the order is the plan, and the last two ask nothing.
export type Kind = 'broken' | 'missing' | 'outdated' | 'look' | 'unread' | 'agent' | 'ready';
export const ORDER: Kind[] = ['broken', 'missing', 'outdated', 'look', 'unread', 'agent', 'ready'];

// an agent's approval settles a text where the project says so, and it keeps a name of its own
export const settled = (kind: Kind): boolean => kind === 'agent' || kind === 'ready';

const rank = (kind: Kind) => ORDER.indexOf(kind);

export interface Item {
  row: Row;
  cell: Cell;
  kind: Kind;
  why: string;
}

// what does not ship right: the work an agent is handed, and what the numbers of the panel count
export const WORK: readonly Kind[] = ['broken', 'missing', 'outdated', 'look'];

// a signal only asks for a look while nobody has read the text: a person's reading settles it
export function kindOf(cell: Cell): Kind {
  if (cell.state === 'broken') return 'broken';
  if (cell.state === 'missing') return 'missing';
  if (isOutdated(cell)) return 'outdated';
  if (cell.state === 'draft') return cell.reasons.length ? 'look' : 'unread';
  if (cell.state === 'agent') return 'agent';
  return 'ready';
}

export function itemOf(row: Row, cell: Cell): Item {
  const kind = kindOf(cell);
  return { row, cell, kind, why: whyOf(cell, kind) };
}

export function itemsOf(panel: Panel, locale: string): Item[] {
  const at = panel.targets.indexOf(locale);
  return at < 0 ? [] : panel.rows.map((row) => itemOf(row, row.cells[at]!));
}

export interface Counts extends Record<Kind, number> {
  // the texts that need work: one nobody has read, with nothing odd in it, ships as it is
  todo: number;
  total: number;
}

export function countsOf(items: readonly Item[]): Counts {
  const out: Counts = {
    broken: 0,
    missing: 0,
    outdated: 0,
    look: 0,
    unread: 0,
    agent: 0,
    ready: 0,
    todo: 0,
    total: items.length,
  };
  for (const { kind } of items) out[kind]++;
  for (const kind of WORK) out.todo += out[kind];
  return out;
}

// the language that needs the most, first: by the worst it has, and then by how much of it
export function worstFirst(a: Counts, b: Counts): number {
  const worst = (counts: Counts) => {
    const at = WORK.findIndex((kind) => counts[kind] > 0);
    return at < 0 ? WORK.length : at;
  };
  return worst(a) - worst(b) || b.todo - a.todo;
}

// every text settled: the strip lights up, an agent's approvals among them
export const lit = (items: readonly Item[]): boolean =>
  items.length > 0 && items.every((item) => settled(item.kind));

export interface Area {
  name: string;
  n: number;
}

export function areasOf(rows: readonly Row[]): Area[] {
  const out: Area[] = [];
  for (const { area } of rows) {
    const last = out.at(-1);
    if (last?.name === area) last.n++;
    else out.push({ name: area, n: 1 });
  }
  return out;
}

export interface Section {
  kind: Kind;
  items: Item[];
}

// the row being written in keeps its place, whatever an agent saves over it meanwhile
export interface Held {
  key: string;
  kind: Kind;
}

export function sectionsOf(items: readonly Item[], area = '', held?: Held | null): Section[] {
  const groups = new Map<Kind, Item[]>(ORDER.map((kind) => [kind, []]));
  for (const item of items) {
    const here = held?.key === item.row.key ? held.kind : item.kind;
    if (!area || item.row.area === area) groups.get(here)!.push(item);
  }
  // what a signal says about a text somebody read is worth a second look, so those open the list
  for (const kind of ORDER.filter(settled)) {
    groups.get(kind)!.sort((a, b) => Number(!!b.why) - Number(!!a.why));
  }
  return ORDER.map((kind) => ({ kind, items: groups.get(kind)! })).filter((s) => s.items.length);
}

// the texts to go through one by one, in the order you would want to deal with them
export function readingOf(items: readonly Item[], kinds: readonly Kind[]): string[] {
  return items
    .filter((item) => kinds.includes(item.kind))
    .sort((a, b) => rank(a.kind) - rank(b.kind))
    .map((item) => item.row.key);
}

export const ASKS: readonly Kind[] = ORDER.filter((kind) => !settled(kind));
// what a person settles by reading a text: saving it as it was is reading it
export const READS: readonly Kind[] = ['outdated', 'look', 'unread', 'agent'];

// a machine wrote between two reads: a text that is new or different, approved by it or not
export function arrived(before: Panel, after: Panel): boolean {
  const had = new Map(before.rows.map((row) => [row.key, row]));
  return after.targets.some((locale, at) => {
    // a language that was not here is all new, and a catalog that came back to life is not
    if (before.unreadable.includes(locale)) return false;
    const then = before.targets.indexOf(locale);
    return after.rows.some((row) => {
      const cell = row.cells[at]!;
      if (cell.state !== 'draft' && cell.state !== 'agent') return false;
      return cell.text !== (had.get(row.key)?.cells[then]?.text ?? '');
    });
  });
}

// Doctor counts the texts too, and the home screen says it one by one: the setup is the rest.
export const COUNTED: readonly string[] = ['translations', 'outdated', 'drafts', 'keys', 'extras'];

export interface Tick {
  kind: Kind;
  key: string;
  area: string;
  more: number;
  // where the texts do not fit, how far up each kind reaches: the tallest is drawn first
  fill?: Fill[];
}

export interface Fill {
  kind: Kind;
  // where it ends, in percent of the tick
  to: number;
}

// fewer than this and one text among many would not be seen
const LEAST = 8;

// what waits in a tick of many texts: a broken one takes it whole, and the rest take their share
function fillOf(group: readonly Item[]): Fill[] {
  if (group.some(({ kind }) => kind === 'broken')) return [{ kind: 'broken', to: 100 }];
  const out: Fill[] = [];
  let at = 0;
  for (const kind of [...ORDER].reverse()) {
    const n = settled(kind) ? 0 : group.filter((item) => item.kind === kind).length;
    if (!n) continue;
    at = Math.min(100, at + Math.max(LEAST, (n / group.length) * 100));
    out.unshift({ kind, to: Math.round(at) });
  }
  return out;
}

// One tick per text, or one for a few neighbours: it opens the worst and fills with what waits.
export function ticksOf(items: readonly Item[], areas: readonly Area[], room: number): Tick[] {
  const out: Tick[] = [];
  // no room yet is a strip nobody has measured: a tick per text there is drawn to be thrown away
  if (!room) return out;
  let at = 0;
  for (const area of areas) {
    const mine = items.slice(at, at + area.n);
    const fits = items.length <= room;
    const n = fits ? mine.length : Math.max(1, Math.floor((mine.length / items.length) * room));
    for (let i = 0; i < n; i++) {
      const from = Math.floor((i * mine.length) / n);
      const group = mine.slice(from, Math.floor(((i + 1) * mine.length) / n));
      if (!group.length) continue;
      const worst = group.reduce((a, b) => (rank(b.kind) < rank(a.kind) ? b : a));
      const tick = { kind: worst.kind, key: worst.row.key, area: area.name };
      out.push({ ...tick, more: group.length - 1, ...(!fits && { fill: fillOf(group) }) });
    }
    at += area.n;
  }
  return out;
}

export interface Zone {
  name: string;
  // texts, not ticks: a tick can stand for its neighbours
  n: number;
  ticks: Tick[];
  // what Enter opens: the text of this zone that asks the most
  worst: string;
}

// the strip, one area after another: each is one stop for the keyboard and one label
export function zonesOf(ticks: readonly Tick[]): Zone[] {
  const out: Zone[] = [];
  for (const tick of ticks) {
    const last = out.at(-1);
    const zone = last?.name === tick.area ? last : undefined;
    if (!zone) {
      out.push({ name: tick.area, n: 1 + tick.more, ticks: [tick], worst: tick.key });
      continue;
    }
    zone.n += 1 + tick.more;
    zone.ticks.push(tick);
    const held = zone.ticks.find((other) => other.key === zone.worst)!;
    if (rank(tick.kind) < rank(held.kind)) zone.worst = tick.key;
  }
  return out;
}

// JetBrains Mono is 0.6 em wide, and the names over the strip are 12px
const MONO = 7.2;

// a name that does not fit over its own part of the strip is not drawn, so none is ever cut
export function fitsName(name: string, n: number, total: number, width: number): boolean {
  return name !== '' && (n / total) * width > name.length * MONO + 4;
}
