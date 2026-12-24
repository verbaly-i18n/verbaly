import { styleText } from 'node:util';
import { toPanel, type RawState } from '../ui/logic/model';
import { HOME, partsOf } from '../ui/logic/words';
import { countsOf, itemsOf, worstFirst, type Counts, type Kind } from '../ui/logic/work';

// The terminal says what the first screen says, in the same words: which language needs you.

// more than these and the lines stop being read: the rest is one line, and the panel has them all
const MOST = 8;

const dim = (text: string) => styleText('dim', text);
const listed = new Intl.ListFormat('en');

export function headLine(version: string, ms: number): string {
  const name = styleText(['bgGreen', 'black'], ' Verbaly Studio ');
  return `\n ${name} ${dim(`${version}  ready in ${ms} ms`)}`;
}

export const addressLine = (url: string): string => `\n  ${styleText('cyan', `→ ${url}`)}`;
export const openedLine = (): string => dim('    opened in your browser');
// an agent started it, and the key that opens the page went to the browser alone
export const openedForPersonLine = (): string =>
  dim('    opened in the browser of the person you work with, who has the key');
export const stopLine = (): string => `\n${dim('  Ctrl+C to stop')}\n`;

interface Language {
  locale: string;
  counts: Counts;
}

// every mark sits next to words that say the same, so nothing is lost where there is no color
const MARKS = { bad: ['red', '✗'], look: ['yellow', '⚠'], good: ['green', '✓'] } as const;
const marked = (mark: keyof typeof MARKS, text: string): string => {
  const [color, sign] = MARKS[mark];
  return `  ${styleText(color, sign)} ${text}`;
};

function languageLine({ locale, counts }: Language, width: number): string {
  const said = partsOf(counts).map(({ kind, text }) => paintKind(kind, text));
  return marked(counts.broken ? 'bad' : 'look', `${locale.padEnd(width)}   ${said.join(' · ')}`);
}

const paintKind = (kind: Kind, text: string) => (kind === 'broken' ? styleText('red', text) : text);

export function projectLines(state: RawState): string[] {
  const panel = toPanel(state);
  const languages = panel.targets.map((locale) => ({
    locale,
    counts: countsOf(itemsOf(panel, locale)),
  }));
  const waiting = languages
    .filter(({ counts }) => counts.todo > 0)
    .sort((a, b) => worstFirst(a.counts, b.counts));
  const ready = languages.filter(({ counts }) => counts.todo === 0).map(({ locale }) => locale);
  const shown = waiting.slice(0, MOST);
  const width = Math.max(0, ...shown.map(({ locale }) => locale.length));

  const out = panel.problems.map(({ scope, message }) => marked('bad', `${scope}: ${message}`));
  if (panel.undefined.length) {
    const n = panel.undefined.length;
    out.push(marked('bad', `${n} ${n === 1 ? 'key' : 'keys'} in your code with no text`));
  }
  out.push(...shown.map((language) => languageLine(language, width)));
  const more = waiting.length - shown.length;
  if (more > 0) out.push(dim(`    and ${more} more ${more === 1 ? 'language' : 'languages'}`));
  if (ready.length > MOST) out.push(marked('good', `${ready.length} languages are ready`));
  else if (ready.length) {
    out.push(marked('good', `${listed.format(ready)} ${ready.length === 1 ? 'is' : 'are'} ready`));
  }
  const unread = languages.reduce((n, { counts }) => n + counts.unread, 0);
  if (unread) out.push(dim(`    ${HOME.unread(unread, waiting.length > 0)}`));
  if (!languages.length && !out.length && panel.rows.length) {
    out.push(`    ${panel.rows.length} texts in ${panel.sourceLocale}, and no other language yet`);
  }
  return out;
}
