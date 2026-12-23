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
  out.todo = out.total - out.ready - out.agent;
  return out;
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
export const UNREAD: readonly Kind[] = ['look', 'unread'];

// what a machine leaves: news asks a person to read it, and an agent's approval still came in
export const MACHINE: readonly Cell['state'][] = ['draft', 'agent'];

// what a machine wrote between two reads: a text that is new or different, and that nobody read
export function arrived(
  before: Panel,
  after: Panel,
  states: readonly Cell['state'][] = ['draft'],
): Map<string, string[]> {
  const had = new Map(before.rows.map((row) => [row.key, row]));
  const out = new Map<string, string[]>();
  after.targets.forEach((locale, at) => {
    // a language that was not here is all news, and a catalog that came back to life is none
    if (before.unreadable.includes(locale)) return;
    const then = before.targets.indexOf(locale);
    const keys = after.rows
      .filter((row) => {
        const cell = row.cells[at]!;
        if (!states.includes(cell.state)) return false;
        return cell.text !== (had.get(row.key)?.cells[then]?.text ?? '');
      })
      .map((row) => row.key);
    if (keys.length) out.set(locale, keys);
  });
  return out;
}

// Doctor counts the texts too, and the home screen says it one by one: the setup is the rest.
export const COUNTED: readonly string[] = ['translations', 'outdated', 'drafts', 'keys', 'extras'];

export interface Tick {
  kind: Kind;
  key: string;
  area: string;
  more: number;
}

// One tick per text. When they do not fit, neighbours of one area share one, and the worst shows.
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
      out.push({ kind: worst.kind, key: worst.row.key, area: area.name, more: group.length - 1 });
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
