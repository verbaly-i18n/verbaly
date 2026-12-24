import type { Change, Changes } from '../../git/changes';
import { englishName } from './handoff';
import type { Panel } from './model';
import { itemOf, type Item } from './work';

// one language of a text that changed; none of the project's rows is a key no text of yours has
export interface Said {
  change: Change;
  item?: Item;
}

// a text once, with what changed of it in every language
export interface Text {
  key: string;
  source?: string;
  // the text you wrote, when that is what changed
  wrote?: Change;
  said: Said[];
}

// what somebody has to see before the rest: worst first, and most changes are in the last two
export type GroupId = 'broken' | 'look' | 'agent' | 'new' | 'rest';
const GROUPS: readonly GroupId[] = ['broken', 'look', 'agent', 'new', 'rest'];

// without `live`, what a past commit did: how each text stands today says nothing about it
export function textsOf(panel: Panel, changes: readonly Change[], live = true): Text[] {
  const rows = new Map(panel.rows.map((row, at) => [row.key, { row, at }]));
  const texts = new Map<string, Text>();
  for (const change of changes) {
    const row = rows.get(change.key)?.row;
    let text = texts.get(change.key);
    if (!text) {
      text = { key: change.key, source: row?.source, said: [] };
      texts.set(change.key, text);
    }
    if (change.locale === panel.sourceLocale) text.wrote = change;
    else {
      const cell = row?.cells[panel.targets.indexOf(change.locale)];
      text.said.push({ change, item: live && row && cell ? itemOf(row, cell) : undefined });
    }
  }
  // the order of the app, and at the end what only a translation has
  const place = ({ key }: Text) => rows.get(key)?.at ?? rows.size;
  return [...texts.values()].sort((a, b) => place(a) - place(b));
}

// an agent's approval counts where something in the text did not match
const doubtful = ({ item }: Said) => item?.kind === 'agent' && item.why !== '';

function groupOf({ wrote, said }: Text): GroupId {
  if (said.some(({ item }) => item?.kind === 'broken')) return 'broken';
  if (said.some(({ item }) => item?.kind === 'look')) return 'look';
  if (said.some(doubtful)) return 'agent';
  return wrote && !wrote.before ? 'new' : 'rest';
}

export interface Group {
  id: GroupId;
  texts: Text[];
}

export function groupsOf(texts: readonly Text[]): Group[] {
  const found = new Map<GroupId, Text[]>(GROUPS.map((id) => [id, []]));
  for (const text of texts) found.get(groupOf(text))!.push(text);
  return GROUPS.map((id) => ({ id, texts: found.get(id)! })).filter((g) => g.texts.length);
}

// the same texts, a language at a time, with the one you write in first
export function byLanguage(
  panel: Panel,
  texts: readonly Text[],
): { locale: string; texts: Text[] }[] {
  return panel.locales
    .map((locale) => {
      const mine = locale === panel.sourceLocale;
      const some = texts.flatMap((text) => {
        const said = text.said.filter(({ change }) => change.locale === locale);
        if (mine ? !text.wrote : !said.length) return [];
        return [{ ...text, wrote: mine ? text.wrote : undefined, said }];
      });
      return { locale, texts: some };
    })
    .filter((group) => group.texts.length);
}

const names = new Intl.ListFormat('en');
const quoted = (path: string) => (/[^\w./-]/.test(path) ? `"${path}"` : path);

// the command Studio copies and never runs: every file it has to add, and what is in it
export function commitOf({ files, changes }: Pick<Changes, 'files' | 'changes'>): string {
  const locales = [...new Set(changes.map(({ locale }) => englishName(locale)))];
  const n = new Set(changes.map(({ key }) => key)).size;
  return [
    `git add ${files.map(quoted).join(' ')}`,
    `git commit -m "${names.format(locales)}: ${n} ${n === 1 ? 'text' : 'texts'}"`,
  ].join('\n');
}

// what a doubt said of a text, for the side of the source: the first language that has one
export const whyOfText = ({ said }: Text): string =>
  said.find(({ item }) => item && (item.kind === 'look' || item.kind === 'agent') && item.why)?.item
    ?.why ?? '';
