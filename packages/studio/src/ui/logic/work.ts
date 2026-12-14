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
export const UNREAD: readonly Kind[] = ['look', 'unread'];

// what a machine wrote between two reads: a text that is new or different, and that nobody read
export function arrived(before: Panel, after: Panel): Map<string, string[]> {
  const had = new Map(before.rows.map((row) => [row.key, row]));
  const out = new Map<string, string[]>();
  after.targets.forEach((locale, at) => {
    // a language that was not here is all news, and a catalog that came back to life is none
    if (before.unreadable.includes(locale)) return;
    const then = before.targets.indexOf(locale);
    const keys = after.rows
      .filter((row) => {
        const cell = row.cells[at]!;
        if (cell.state !== 'draft') return false;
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
  // the first of its area, where the strip leaves a gap
  first: boolean;
  more: number;
}

// One tick per text. When they do not fit, neighbours of one area share one, and the worst shows.
export function ticksOf(items: readonly Item[], areas: readonly Area[], room: number): Tick[] {
  const out: Tick[] = [];
  let at = 0;
  for (const area of areas) {
    const mine = items.slice(at, at + area.n);
    const fits = !room || items.length <= room;
    const n = fits ? mine.length : Math.max(1, Math.floor((mine.length / items.length) * room));
    for (let i = 0; i < n; i++) {
      const from = Math.floor((i * mine.length) / n);
      const group = mine.slice(from, Math.floor(((i + 1) * mine.length) / n));
      if (!group.length) continue;
      const worst = group.reduce((a, b) => (rank(b.kind) < rank(a.kind) ? b : a));
      const first = i === 0 && at > 0;
      out.push({ kind: worst.kind, key: worst.row.key, first, more: group.length - 1 });
    }
    at += area.n;
  }
  return out;
}
