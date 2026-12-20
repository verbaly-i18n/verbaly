import type { Panel, Undefined } from './model';
import type { Item } from './work';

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
  return `This project lets you approve: read each one again and approve what holds with the verbaly_approve tool, or with \`npx verbaly review <keys> --locale ${locale} --approve --agent\`. I read what you leave.`;
}

export function handTexts(panel: Panel, items: readonly Item[]): Handoff {
  const locale = items[0]!.cell.locale;
  const name = englishName(locale);
  const source = englishName(panel.sourceLocale);
  const one = items.length === 1;
  const list = items.map(({ row, cell, kind, why }, at) =>
    [
      `${at + 1}. ${row.key}${row.origins[0] ? ` (used in ${row.origins.slice(0, 3).join(', ')})` : ''}`,
      `   ${source}: ${row.source}`,
      ...(cell.text ? [`   ${name} now: ${cell.text}`] : []),
      ...(kind === 'missing' || why
        ? [`   Problem: ${kind === 'missing' ? 'it has no translation' : why}`]
        : []),
    ].join('\n'),
  );
  return {
    title: `Hand ${one ? 'this text' : `these ${items.length} texts`} to your agent`,
    text: [
      `Write ${one ? 'this' : `these ${items.length}`} ${name} translation${one ? '' : 's'} in this Verbaly project.`,
      ...list,
      `Keep every {param} and every tag of the ${source} text.`,
      `Save ${one ? 'it' : 'them'} with the verbaly_write_drafts tool: locale "${locale}", overwrite true. Without that tool, write a CSV file with the columns key, source and target, and run \`npx verbaly import <file> --locale ${locale} --draft --overwrite\`. Never write in ${panel.dir}/${locale}.json by hand: ${one ? 'it' : 'they'} would not wait for anybody to read ${one ? 'it' : 'them'}.`,
      `Finish with \`npx verbaly check\`. ${afterSaving(panel, locale)}`,
    ].join('\n\n'),
  };
}

export function handKeys(panel: Panel, keys: readonly Undefined[]): Handoff {
  const one = keys.length === 1;
  return {
    title: `Hand ${one ? 'this key' : `these ${keys.length} keys`} to your agent`,
    text: [
      `My code calls ${one ? 'a key' : 'keys'} that no Verbaly catalog has, so \`npx verbaly check\` fails.`,
      keys.map((entry, at) => `${at + 1}. ${entry.key} (${entry.files.join(', ')})`).join('\n'),
      `If a key is a typo, fix it in the code. If its text is new, add it to ${panel.dir}/${panel.sourceLocale}.json and run \`npx verbaly extract\`.`,
      'Finish with `npx verbaly check`.',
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
