// The shapes the panel reads: StudioState restated, so the UI never imports Node code.

// `agent` is a machine's text that an agent approved and no person has read
export type MessageState = 'done' | 'agent' | 'draft' | 'missing' | 'broken';

// the reason travels with the signal: what the row says is prose, not a label
export interface Reason {
  signal: string;
  text: string;
}

export interface Cell {
  locale: string;
  text: string;
  state: MessageState;
  issue?: string;
  reasons: Reason[];
}

// the source changed after it was written: a reason to look, and never a state of its own
const OUTDATED: Reason = { signal: 'outdated', text: 'written for an older text' };

export function isOutdated(cell: Cell): boolean {
  return cell.reasons.some((reason) => reason.signal === OUTDATED.signal);
}

// a save lands as the server stored it: whitespace is no translation, so the cell is missing again
export function savedCell(cell: Cell, stored: string): void {
  keptCell(cell);
  cell.text = stored;
  cell.state = stored ? 'done' : 'missing';
  cell.issue = undefined;
}

// somebody read it against the text of today; what it answers is what undo assigns back
export function keptCell(cell: Cell): Pick<Cell, 'state' | 'reasons'> {
  const { state, reasons } = cell;
  if (state === 'draft' || state === 'agent') cell.state = 'done';
  cell.reasons = reasons.filter((reason) => reason.signal !== OUTDATED.signal);
  return { state, reasons };
}

export interface Row {
  key: string;
  source: string;
  // the part of the app it belongs to, '' when nothing says
  area: string;
  cells: Cell[];
  origins: string[];
}

export interface Undefined {
  key: string;
  files: string[];
}

export interface Extra {
  locale: string;
  key: string;
  files: string[];
}

export interface Problem {
  scope: string;
  message: string;
}

export interface Panel {
  root: string;
  // the catalogs, named from the root: what a person or an agent would type
  dir: string;
  scanning: boolean;
  // who approves here: a person, or the agent as well
  review: 'person' | 'agent';
  // a provider that can translate from here
  provider: boolean;
  sourceLocale: string;
  locales: string[];
  // the languages you translate into, without the ones whose catalog cannot be read
  targets: string[];
  unreadable: string[];
  rows: Row[];
  // a key the code calls that no catalog defines: it fails the gate and has no row to live in
  undefined: Undefined[];
  extra: Extra[];
  problems: Problem[];
}

type Catalogs = Record<string, Record<string, unknown>>;

export interface RawState {
  root: string;
  dir: string;
  // the mark the files had when this was read, the one a pulse is compared with
  rev?: string;
  sourceLocale: string;
  locales: string[];
  // include: [] means scanning is off, which is not the same as having found nothing
  scanning: boolean;
  catalogs: Catalogs;
  origins: Record<string, string[]>;
  review?: 'person' | 'agent';
  provider?: boolean;
  drafts: Record<string, string[]>;
  approvedByAgent?: Record<string, string[]>;
  triage: Record<string, Record<string, Reason[]>>;
  check: {
    broken: { locale: string; key: string; severity: string; issue: string }[];
    outdated?: { locale: string; key: string }[];
    unknown?: { key: string; files: string[] }[];
    extra?: { locale: string; key: string; files: string[] }[];
  };
  problems: Problem[];
}

// the state is parsed JSON: a key named constructor must not find the member every object has
function own<T>(map: Record<string, T> | undefined, key: string): T | undefined {
  return map && Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}

// the server sends a catalog flat and a fixture may nest it: either way, a map with no prototype
function flatten(
  tree: Record<string, unknown>,
  prefix = '',
  out: Record<string, string> = Object.create(null),
) {
  for (const [key, value] of Object.entries(tree)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out[path] = value;
    else if (value && typeof value === 'object' && !Array.isArray(value)) {
      flatten(value as Record<string, unknown>, path, out);
    }
  }
  return out;
}

// The first segment, the unit `bundle.exclude` matches: an underscore guess measures worse.
export function groupOf(key: string): string | null {
  const at = key.indexOf('.');
  return at > 0 ? key.slice(0, at) : null;
}

// a framework names these files itself, so the folder is what says which screen it is
const NAMELESS = /^\+?(?:index|page|layout|route|server|error|loading|default)$/;

// a generated key says nothing about its place, and the file that uses it does
export function areaOf(key: string, origins: string[]): string {
  const group = groupOf(key);
  if (group !== null) return group;
  const path = (origins[0] ?? '').split('/').filter(Boolean);
  const file = (path.pop() ?? '').replace(/\.[^.]*$/, '');
  // a route group or a parameter is a folder only the framework reads
  const folder = path.filter((name) => !/^[([]/.test(name)).at(-1);
  return NAMELESS.test(file) && folder ? folder : file;
}

const SEPARATORS = /[\\/]+/;
const slashed = (path: string) => path.split(SEPARATORS).join('/');

export function projectName(root: string): string {
  return root.split(SEPARATORS).filter(Boolean).at(-1) ?? root;
}

export function toPanel(raw: RawState): Panel {
  // no prototype, like the map the server answers with: a locale named __proto__ is a name
  const flat: Record<string, Record<string, string>> = Object.create(null);
  for (const locale of raw.locales) flat[locale] = flatten(raw.catalogs[locale] ?? {});

  // the separator is the escape, never the byte: a raw NUL makes git call this file binary
  const broken = new Map<string, string>();
  // a plural form the language asks for: it renders, so it is something to look at and no more
  const warned = new Map<string, Reason[]>();
  for (const { locale, key, severity, issue } of raw.check.broken) {
    const at = `${locale}\u0000${key}`;
    if (severity === 'error') broken.set(at, issue);
    else warned.set(at, [...(warned.get(at) ?? []), { signal: 'plural', text: issue }]);
  }
  const outdated = new Set(
    (raw.check.outdated ?? []).map((entry) => `${entry.locale}\u0000${entry.key}`),
  );
  const setsOf = (lists: Record<string, string[]> = {}): Map<string, Set<string>> =>
    new Map(Object.entries(lists).map(([locale, keys]) => [locale, new Set(keys)]));
  const drafts = setsOf(raw.drafts);
  const agent = setsOf(raw.approvedByAgent);

  const source = flat[raw.sourceLocale] ?? {};
  const failed = new Set(raw.problems.map((problem) => problem.scope));
  const others = raw.locales.filter((locale) => locale !== raw.sourceLocale);
  const targets = others.filter((locale) => !failed.has(locale));

  const rows: Row[] = Object.keys(source).map((key) => {
    const origins = own(raw.origins, key) ?? [];
    return {
      key,
      source: source[key] ?? '',
      area: areaOf(key, origins),
      origins,
      cells: targets.map((locale) => {
        const text = own(flat[locale], key) ?? '';
        const issue = broken.get(`${locale}\u0000${key}`);
        const state: MessageState = issue
          ? 'broken'
          : !text
            ? 'missing'
            : drafts.get(locale)?.has(key)
              ? 'draft'
              : agent.get(locale)?.has(key)
                ? 'agent'
                : 'done';
        const odd = [
          ...(warned.get(`${locale}\u0000${key}`) ?? []),
          ...(own(raw.triage?.[locale], key) ?? []),
        ];
        // a broken one has to be written again whatever it was written for, so that is all it says
        const old = text && !issue && outdated.has(`${locale}\u0000${key}`);
        return { locale, text, state, issue, reasons: old ? [OUTDATED, ...odd] : odd };
      }),
    };
  });

  const root = slashed(raw.root);
  const dir = slashed(raw.dir);
  return {
    root: raw.root,
    dir: dir.startsWith(`${root}/`) ? dir.slice(root.length + 1) : dir,
    scanning: raw.scanning,
    review: raw.review ?? 'person',
    provider: raw.provider ?? false,
    sourceLocale: raw.sourceLocale,
    locales: raw.locales,
    targets,
    unreadable: others.filter((locale) => failed.has(locale)),
    rows: byArea(rows),
    undefined: raw.check.unknown ?? [],
    extra: raw.check.extra ?? [],
    problems: raw.problems,
  };
}

// one area is one stretch, in the order the catalog first names it: the strip and the list agree
function byArea(rows: Row[]): Row[] {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    const group = groups.get(row.area);
    if (group) group.push(row);
    else groups.set(row.area, [row]);
  }
  return [...groups.values()].flat();
}

// A command rewrote the catalogs, so every row comes back rather than being patched key by key.
export function applyState(panel: Panel, raw: RawState): void {
  Object.assign(panel, toPanel(raw));
}

export interface Hit {
  key: string;
  source: string;
  // every language whose text matched, the source among them: this is what the list cannot say
  locales: string[];
  text: string;
}

// Search reads every language, and never the key: nobody recalls one.
export function search(panel: Panel, query: string, limit = 40): Hit[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];

  const hits: Hit[] = [];
  for (const row of panel.rows) {
    const found = row.cells.filter((cell) => cell.text.toLowerCase().includes(needle));
    const locales = found.map((cell) => cell.locale);
    const inSource = row.source.toLowerCase().includes(needle);
    if (inSource) locales.unshift(panel.sourceLocale);
    if (!locales.length) continue;
    const text = inSource ? row.source : found[0]!.text;
    hits.push({ key: row.key, source: row.source, locales, text });
    if (hits.length === limit) break;
  }
  return hits;
}

// the sheet marks what you typed, and the split is on the text so no markup is ever built by hand
export function marked(text: string, query: string): [string, string, string] {
  const needle = query.trim();
  const at = text.toLowerCase().indexOf(needle.toLowerCase());
  if (at < 0) return [text, '', ''];
  return [text.slice(0, at), text.slice(at, at + needle.length), text.slice(at + needle.length)];
}
