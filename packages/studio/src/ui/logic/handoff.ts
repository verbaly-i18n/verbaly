import type { Panel, Undefined } from './model';
import { WORK, type Item } from './work';

// Studio has no assistant: it writes the request, and the agent you already use does the work.
export interface Handoff {
  title: string;
  text: string;
}

const english = new Intl.DisplayNames('en', { type: 'language' });

// the agent reads English and the code, never the name a language gives itself
export function englishName(locale: string): string {
  try {
    return english.of(locale) ?? locale;
  } catch {
    return locale;
  }
}

// what happens once they are saved: you read them, or the project lets the agent approve them
function afterSaving(panel: Panel, locale: string): string {
  if (panel.review !== 'agent') return 'I read them in Studio, so do not approve anything.';
  return `This project lets you approve: set approve to true in verbaly_write_drafts, or run \`npx verbaly review --locale ${locale} --approve --agent\` after the import. Tell me which ones you approved over a doubt.`;
}

const counted = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// past this many a request names no more texts: the agent has a tool that lists them all
const NAMED = 20;

function missingPart(items: readonly Item[]): string {
  const by = new Map<string, string[]>();
  for (const { cell, row } of items) {
    const keys = by.get(cell.locale);
    if (keys) keys.push(row.key);
    else by.set(cell.locale, [row.key]);
  }
  const named = items.length <= NAMED;
  const list = [...by].map(
    ([locale, keys]) => `${locale} ${named ? keys.join(', ') : keys.length}`,
  );
  const lines = named ? `\n${list.map((line) => `- ${line}`).join('\n')}` : ` ${list.join(', ')}.`;
  return `Missing (${items.length}):${lines}${named ? '\n' : ' '}The verbaly_missing tool lists them with their source text, and \`npx verbaly export --missing --format csv\` writes them in a file.`;
}

// why a text has to be written again, for a reader who did not write the source
function reasonOf({ kind, cell }: Item): string {
  if (kind === 'broken') return cell.issue ?? 'it does not render';
  const said = cell.reasons.filter(({ signal }) => signal !== 'outdated').map(({ text }) => text);
  if (kind === 'outdated') said.unshift('the source text changed after it');
  return said.join('; ');
}

// a list cut where it stops being read, with who says the rest
function named(items: readonly string[], rest: string): string {
  const lines = items.slice(0, NAMED).map((line) => `- ${line}`);
  if (items.length > NAMED) lines.push(`- and ${items.length - NAMED} more: ${rest}`);
  return lines.join('\n');
}

function wrongPart(said: string, items: readonly Item[], rest: string): string {
  const lines = items.map((item) => `${item.cell.locale} ${item.row.key}: ${reasonOf(item)}`);
  return `${said}:\n${named(lines, rest)}`;
}

function lostPart(panel: Panel, lost: readonly Undefined[]): string {
  const keys = lost.map(({ key, files }) => `${key} (${files.join(', ')})`);
  return `My code calls ${counted(lost.length, 'key')} that no catalog has, so \`npx verbaly check\` fails:\n${named(keys, '`npx verbaly check` lists them')}\nIf a key is a typo, fix it in the code. If its text is new, add it to ${panel.dir}/${panel.sourceLocale}.json and run \`npx verbaly extract\`.`;
}

function savingPart(panel: Panel): string {
  const agent = panel.review === 'agent';
  return [
    'Keep every {param} and every tag.',
    `Save with the verbaly_write_drafts tool, overwrite true${agent ? ' and approve true' : ''}.`,
    `Without that tool, write a CSV file for each language with the columns key, source and target, and run \`npx verbaly import <file> --locale <language> ${agent ? '--agent' : '--draft'} --overwrite\`.`,
    `Never write in ${panel.dir}/<language>.json by hand: nobody would know a machine wrote it.`,
  ].join(' ');
}

// One request for everything that needs work, however many languages and texts it is.
export function handWork(
  panel: Panel,
  items: readonly Item[],
  lost: readonly Undefined[] = [],
): Handoff {
  const work = items.filter(({ kind }) => WORK.includes(kind));
  const missing = work.filter(({ kind }) => kind === 'missing');
  const wrong = work.filter(({ kind }) => kind === 'broken' || kind === 'outdated');
  // a doubt can turn out to be nothing: "Total" is the same word in Spanish
  const look = work.filter(({ kind }) => kind === 'look');
  const languages = [...new Set(work.map(({ cell }) => cell.locale))];
  const where =
    languages.length === 1 ? englishName(languages[0]!) : `${languages.length} languages`;
  const texts = counted(work.length, 'text');
  return {
    title: `Hand ${work.length ? texts : counted(lost.length, 'key')} to your agent`,
    text: [
      work.length
        ? `Finish the translations of this Verbaly project: ${texts} in ${where} ${work.length === 1 ? 'needs' : 'need'} work.`
        : 'Fix the keys of this Verbaly project.',
      ...(lost.length ? [lostPart(panel, lost)] : []),
      ...(missing.length ? [missingPart(missing)] : []),
      ...(wrong.length
        ? [wrongPart(`Write again (${wrong.length})`, wrong, listedBy('verbaly_missing', 'check'))]
        : []),
      ...(look.length
        ? [
            wrongPart(
              `Look at (${look.length}), and write again only what is wrong${approving(panel)}`,
              look,
              listedBy('verbaly_drafts', 'review'),
            ),
          ]
        : []),
      ...(work.length ? [savingPart(panel)] : []),
      ['Finish with `npx verbaly check`.', ...(work.length ? [closing(panel)] : [])].join(' '),
    ].join('\n\n'),
  };
}

// an agent with no MCP tools has the command
const listedBy = (tool: string, command: string) =>
  `${tool} or \`npx verbaly ${command}\` lists them`;

// a doubt that holds is not written again, so its approval is a step of its own
const approving = (panel: Panel): string =>
  panel.review === 'agent'
    ? '. Then approve what holds with verbaly_approve or `npx verbaly review <key> --locale <language> --approve --agent`'
    : '';

const closing = (panel: Panel): string =>
  panel.review === 'agent'
    ? 'This project lets you approve: tell me which ones you approved over a doubt.'
    : 'I read them in Studio, so do not approve anything.';

// Given once, in a file the team sees: after it nothing the agent writes waits for anybody.
export function handPermission(): Handoff {
  return {
    title: 'Let your agent approve',
    text: [
      'Let yourself approve the translations of this Verbaly project.',
      [
        "1. Add review: 'agent' to the Verbaly config file.",
        '2. Run `npx verbaly review --approve --agent` to approve what waits today.',
        '3. From now on save and approve in one step: set approve to true in verbaly_write_drafts, or run `npx verbaly import <file> --agent`.',
      ].join('\n'),
      'Tell me which ones you approved over a doubt, and why.',
    ].join('\n\n'),
  };
}

export function handLanguage(panel: Panel, locale: string): Handoff {
  const name = englishName(locale);
  const n = panel.rows.length;
  return {
    title: `Hand ${name} to your agent`,
    text: [
      `Add ${name} (${locale}) to this Verbaly project.`,
      [
        `1. Add "${locale}" to \`locales\` in the Verbaly config file, if the project lists its languages there.`,
        `2. Create ${panel.dir}/${locale}.json holding {} and run \`npx verbaly extract\`.`,
        `3. Write the ${n} translation${n === 1 ? '' : 's'} with the verbaly_write_drafts tool. Without that tool, run \`npx verbaly export --missing --format csv --locales ${locale}\`, fill the target column of the file it names and run \`npx verbaly import <file> --draft\`. Keep every {param} and every tag.`,
        '4. Run `npx verbaly check`.',
      ].join('\n'),
      afterSaving(panel, locale),
    ].join('\n\n'),
  };
}

// the languages people ask for most; anything else is typed as its code
const COMMON =
  'ar bg bn ca cs da de el en en-GB es es-MX et fa fi fr fr-CA he hi hr hu id it ja ko lt lv ms nb nl pl pt pt-BR pt-PT ro ru sk sl sr sv ta th tr uk ur vi zh-Hans zh-Hant'.split(
    ' ',
  );

export interface Offer {
  locale: string;
  name: string;
  own: string;
}

function nameIn(locale: string): string {
  try {
    return new Intl.DisplayNames(locale, { type: 'language' }).of(locale) ?? locale;
  } catch {
    return locale;
  }
}

const offer = (locale: string): Offer => ({
  locale,
  name: englishName(locale),
  own: nameIn(locale),
});

export function languagesFor(query: string, taken: readonly string[], limit = 7): Offer[] {
  const needle = query.trim().toLowerCase();
  const free = COMMON.filter((locale) => !taken.includes(locale)).map(offer);
  const found = free.filter(({ locale, name, own }) =>
    `${locale} ${name} ${own}`.toLowerCase().includes(needle),
  );
  // the code somebody typed beats a name that happens to hold those letters
  found.sort((a, b) => score(b, needle) - score(a, needle));
  if (!found.length && needle) {
    try {
      const [typed] = Intl.getCanonicalLocales(query.trim());
      // Intl takes any well-formed tag: one it cannot name is a word, not a language
      if (typed && !taken.includes(typed) && englishName(typed) !== typed) return [offer(typed)];
    } catch {
      // not a language tag, so there is nothing to offer
    }
  }
  return found.slice(0, limit);
}

function score({ locale, name, own }: Offer, needle: string): number {
  if (locale.toLowerCase() === needle) return 2;
  const starts = [name, own].some((word) => word.toLowerCase().startsWith(needle));
  return needle && starts ? 1 : 0;
}
