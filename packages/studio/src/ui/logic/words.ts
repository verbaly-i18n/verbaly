import { localeName } from 'verbaly';
import type { Changes } from '../../git/changes';
import type { ExtractResult } from '../../jobs/actions';
import type { Cell } from './model';
import type { Counts, Kind } from './work';

// The words are a product decision: each names a checkable fact, never a stage of a workflow.
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const listed = new Intl.ListFormat('en');

const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// the language's own name, with the capital a title needs: "español" starts a line as "Español"
export function nameOf(locale: string): string {
  const name = localeName(locale);
  try {
    return name.charAt(0).toLocaleUpperCase(locale) + name.slice(1);
  } catch {
    return name;
  }
}

// what is asked of you in one language, the heading of its part of the list
export const SECTION: Record<Kind, { title: (n: number) => string; why: string }> = {
  broken: {
    title: (n) => `${n} ${n === 1 ? 'breaks' : 'break'} your site`,
    why: 'The sentence would ship without a value or a tag.',
  },
  missing: { title: (n) => `${n} missing`, why: 'Your visitor sees the text you wrote.' },
  outdated: {
    title: (n) => `${n} written for an older text`,
    why: 'You changed the text after it was translated.',
  },
  look: {
    title: (n) => `${n} worth a look`,
    why: 'Something in them does not match the text you wrote.',
  },
  unread: { title: (n) => `${n} unread`, why: 'A machine wrote them and nobody has looked.' },
  agent: {
    title: (n) => `${n} approved by an agent`,
    why: 'It read them again, and no person has.',
  },
  ready: { title: (n) => `${n} ready`, why: '' },
};

// the same, short: a line under a language holds them all
const PART: Record<Exclude<Kind, 'ready'>, (n: number) => string> = {
  broken: SECTION.broken.title,
  missing: SECTION.missing.title,
  outdated: (n) => `${n} of an older text`,
  look: SECTION.look.title,
  unread: SECTION.unread.title,
  agent: (n) => `${n} approved by your agent`,
};

export interface Part {
  kind: Kind;
  text: string;
  // said quietly after the rest: a text that asks for no work, and pressing it opens those
  quiet?: boolean;
}

export function partsOf(counts: Counts): Part[] {
  const said = (kinds: readonly Exclude<Kind, 'ready'>[], quiet: boolean): Part[] =>
    kinds
      .filter((kind) => counts[kind])
      .map((kind) => ({ kind, text: PART[kind](counts[kind]), ...(quiet && { quiet }) }));
  const work = said(['broken', 'missing', 'outdated', 'look'], false);
  const ready: Part = { kind: 'ready', text: 'Ready to ship' };
  return [...(work.length ? work : [ready]), ...said(['unread', 'agent'], true)];
}

// one word per tick and per mark, for whoever does not see the colour or the shape
export const KIND: Record<Kind, string> = {
  broken: 'Breaks your site',
  missing: 'Missing',
  outdated: 'Written for an older text',
  look: 'Worth a look',
  unread: 'A machine wrote it and nobody has read it',
  agent: 'An agent approved it and no person has read it',
  ready: 'Ready',
};

export function whyOf(cell: Cell, kind: Kind): string {
  const said = (reasons: Cell['reasons']) => reasons.map(({ text }) => `${cap(text)}.`).join(' ');
  if (kind === 'broken') return cell.issue ? `${cap(cell.issue)}.` : '';
  if (kind === 'missing') return 'Your visitor sees the text you wrote.';
  if (kind === 'outdated') {
    const rest = cell.reasons.filter(({ signal }) => signal !== 'outdated');
    return ['The text you wrote changed after this.', said(rest)].filter(Boolean).join(' ');
  }
  return said(cell.reasons);
}

// doctor names the part of the compiler that answered; this says what it means for your project
export const HEALTH: Record<string, string> = {
  config: 'Your settings',
  cli: 'The verbaly command',
  versions: 'The Verbaly packages you have installed',
  catalogs: 'Your catalogs',
  locales: 'The names of your languages',
  routing: 'Where the language lives in your urls',
  plugin: 'The piece that wires your build',
  types: 'The generated types',
  sources: 'Reading your code',
  orphans: 'Keys nothing in your code uses',
  extras: 'Keys only a translation has',
  bundle: 'What the browser downloads',
  dates: 'The time zone of your dates',
  translations: 'The translations themselves',
  source: 'Your source catalog',
  imports: 'How your code imports t',
  messages: 'The messages in your code',
  keys: 'The keys your code reads',
  'source texts': 'Texts the code and the catalog write differently',
  outdated: 'Translations of an older text',
  state: 'The verbaly.lock file',
  drafts: 'Machine translations nobody has read',
};

export const NAV = {
  home: 'Home',
  changes: 'Changes',
  setup: 'Setup',
  languages: 'Languages',
  add: 'Add a language',
  search: 'Search a text',
  label: 'Studio',
  toFix: 'to fix',
} as const;

// the strip of a language on Home: one stop, and the arrows walk its areas
export const STRIP = {
  label: (name: string) => `Areas of ${name}`,
  zone: (n: number) => plural(n, 'text'),
} as const;

export const THEME = { light: 'Use the light theme', dark: 'Use the dark theme' } as const;

export const LIVE = {
  watching: 'Watching your files',
  arriving: 'New texts are arriving',
  translating: 'Translating',
  finding: 'Reading your code',
  stopped: 'Stopped',
  replaced: 'An older address',
} as const;

export type Live = keyof typeof LIVE;

// half a window has room for one word where nothing happens
export const LIVE_SHORT: Partial<Record<Live, string>> = { watching: 'Live' };

interface Flags {
  stopped: boolean;
  replaced: boolean;
  job: unknown;
  finding: boolean;
  arriving: boolean;
}

// what Studio is doing, the one that matters most: a stopped server says nothing else is true
export function liveOf({ stopped, replaced, job, finding, arriving }: Flags): Live {
  if (stopped) return replaced ? 'replaced' : 'stopped';
  if (job) return 'translating';
  if (finding) return 'finding';
  return arriving ? 'arriving' : 'watching';
}

export const HOME = {
  todo: (n: number, languages: number) =>
    `${plural(n, 'text needs', 'texts need')} work in ${plural(languages, 'language')}`,
  ready: 'Every language is ready to ship',
  single: (n: number, name: string) => `${plural(n, 'text')} in ${name}, and no other language yet`,
  singleWhy: 'Add a language and its texts show up here, next to the ones you wrote.',
  empty: 'No texts yet',
  emptyWhy: (dir: string) =>
    `Studio reads the catalogs in ${dir}. Write a text in your code and find it, or run npx verbaly init to start.`,
  find: 'Find new text',
  share: (ready: number, total: number) => `${ready} of ${total} ready`,
  hand: (n: number) => (n === 1 ? 'Hand it to your agent' : `Hand all ${n} to your agent`),
  seeWork: (n: number) => `See ${n}`,
  seeWorkIn: (n: number, name: string) => `See ${n} in ${name}`,
  done: 'Ready to ship:',
  unread: (n: number, more: boolean) =>
    `${n}${more ? ' more' : ''} ${n === 1 ? 'is' : 'are'} unread, with nothing odd in ${n === 1 ? 'it' : 'them'}.`,
  unreadWhy: (n: number) =>
    `A machine wrote ${n === 1 ? 'it, and it keeps' : 'them, and they keep'} every value and tag of your text.`,
  permit: 'Let your agent approve',
  unreadable: 'Cannot be read',
  unreadableWhy: (file: string) => `It comes back as soon as ${file} is fixed`,
  translating: (done: number, total: number) => `Translating ${done} of ${total}`,
  since: { commit: 'Since your last commit', start: 'Since you started Studio' },
  changed: (n: number) => (n ? `${plural(n, 'text')} changed.` : 'No text has changed.'),
  seeChanges: 'See the changes',
  setup: 'Your setup',
  setupFine: 'Everything is wired.',
  setupBad: (n: number) => `${plural(n, 'thing')} could be better.`,
  seeSetup: 'See the setup',
  see: 'See it',
  keyLost: (n: number) =>
    n === 1 ? 'A key in your code has no text.' : `${n} keys in your code have no text.`,
  keyLostWhy: 'Your visitor would read',
  problem: (scope: string) => `${scope} cannot be read.`,
} as const;

export const LIST = {
  todo: (todo: number, total: number) =>
    `${todo} of ${total} ${todo === 1 ? 'needs' : 'need'} work.`,
  waits: (unread: number) =>
    `Nothing needs work, and ${unread} ${unread === 1 ? 'is' : 'are'} unread.`,
  done: (total: number) => `All ${total} are ready.`,
  every: 'Every area',
  area: 'Area',
  compare: 'Compare languages',
  oneByOne: 'Read one by one',
  hand: 'Hand to your agent',
  handAll: (n: number) => `Hand ${n} to your agent`,
  provider: 'Translate with your provider',
  readAll: (n: number) => `Mark ${n} as read`,
  wasRead: (n: number) => `${n} marked as read`,
  show: 'Show',
  hide: 'Hide',
  more: (left: number) => `Show more, ${left} left`,
  second: (n: number) => `${n} may deserve a second look`,
  write: 'Write it',
  still: 'Still right',
  kept: 'Kept for the new text',
  none: 'missing',
  nothingHere: 'Nothing in this area.',
  usedIn: 'Used in',
  scanOff: 'Your config does not scan your code, so there are no files to name.',
  noFiles: 'No file in your code uses it.',
  copyKey: 'Copy the key',
  copied: 'Copied',
  last: (subject: string, who: string) => `Last changed in “${subject}”, ${who}`,
} as const;

export const EDIT = {
  save: 'Save',
  saveNext: 'Save and next',
  cancel: 'Cancel',
  saved: (locale: string) => `Saved in ${locale}.json`,
  insert: (name: string) => `Insert ${name}`,
  forms: 'One line for each number your language tells apart.',
  hash: 'is the number.',
  empty: 'Write it',
  before: 'Before',
  after: 'After',
  reads: 'Your visitor reads',
  gaps: (labels: readonly string[]) =>
    `${labels.length === 1 ? 'A form is' : `${labels.length} forms are`} empty, so ${listed.format(labels)} ${labels.length === 1 ? 'reads' : 'read'} the last one.`,
  slip: {
    brace: () => 'A line has a brace, a bar or a quote that ends it early',
    last: (label: string) => `Write the line of ${label} too: an empty line reads that one`,
  },
  code: 'Edit as code',
  clash: 'This text changed on disk while you were writing:',
  clashEmpty: 'This text was emptied on disk while you were writing.',
  use: 'Use it',
  mine: 'Keep mine',
  back: 'The text you had is back',
  moved: 'It changed on disk meanwhile, so read it again.',
} as const;

export const READ = {
  close: 'Close',
  of: (at: number, total: number) => `${at} of ${total}`,
  label: (name: string) => `Reading ${name}`,
  empty: 'Nothing written yet',
  good: 'Looks good',
  still: 'Still right',
  write: 'Write it',
  fix: 'Fix it',
  edit: 'Edit',
  skip: 'Skip',
  end: (name: string) => `You went through ${name}`,
  sum: (kept: number, changed: number, skipped: number) =>
    [
      `${kept} good as ${kept === 1 ? 'it was' : 'they were'}`,
      `${changed} written by you`,
      ...(skipped ? [`${skipped} skipped`] : []),
    ].join(', ') + '.',
  saved: (file: string, git: boolean) => `It is all in ${file}${git ? ', ready to commit' : ''}.`,
  done: 'Done',
} as const;

type Since = Changes['since'];
const SINCE: Record<Since, string> = { commit: 'your last commit', start: 'you started Studio' };

export const CHANGES = {
  title: (n: number, since: Since) => `${plural(n, 'text')} changed since ${SINCE[since]}`,
  none: (since: Since) => `Nothing changed since ${SINCE[since]}`,
  // a project with no commit has no past but the files Studio opened with
  startWhy: (git: boolean) =>
    `${git ? 'This project has no commit yet' : 'There is no git in this project'}, so Studio compares your texts with the ones it started with.`,
  broken: (n: number) => `${n} ${n === 1 ? 'breaks' : 'break'} your site.`,
  brokenWhy: (n: number, git: boolean) =>
    `Fix ${n === 1 ? 'it' : 'them'} before you ${git ? 'commit' : 'publish'}.`,
  look: (n: number) => `${n} ${n === 1 ? 'is' : 'are'} worth a look.`,
  agent: (n: number) => `Your agent approved ${n} over a doubt.`,
  rest: 'The rest needs nothing from you.',
  fine: 'Nothing in them needs you.',
  source: 'The texts you wrote',
  by: 'How to list them',
  byText: 'By text',
  byLanguage: 'By language',
  group: {
    broken: 'Break your site',
    look: 'Worth a look',
    agent: 'Decided over a doubt',
    new: 'New in your code',
    rest: 'Changed',
  },
  whole: ', in every language',
  copy: 'Copy the commit',
  copied: 'Copied. Studio never commits for you.',
  back: 'Put it back',
  backIn: (key: string, name: string) => `Put back the text of ${key} in ${name}`,
  isBack: {
    commit: 'The text of your last commit is back',
    start: 'The text Studio started with is back',
  },
  isGone: {
    commit: 'Missing again, as in your last commit',
    start: 'Missing again, as when you started Studio',
  },
  before: 'Before',
  now: 'Now',
  removed: 'Removed',
  past: 'Your last commits',
  see: 'See',
  seeIn: (subject: string) => `See the texts of “${subject}”`,
  texts: (n: number, name: string) => `${n} ${name}`,
} as const;

export const SETUP = {
  lost: (n: number) =>
    n === 1 ? 'One key in your code has no text' : `${n} keys in your code have no text`,
  errors: (n: number) => `${plural(n, 'thing')} in your setup ${n === 1 ? 'is' : 'are'} wrong`,
  better: (n: number) => `Your setup works, and ${plural(n, 'thing')} could be better`,
  fine: 'Your setup is fine',
  reading: 'Reading your project',
  lead: 'The same check as npx verbaly doctor. Looking here changes nothing.',
  reads: (n: number) =>
    n === 1 ? 'Your visitor would read the key itself' : 'Your visitor would read the keys',
  readsWhy: (n: number) =>
    `Your code calls ${n === 1 ? 'it' : 'them'} and no catalog has ${n === 1 ? 'it' : 'them'}. npx verbaly check fails until ${n === 1 ? 'it has' : 'they have'} a text.`,
  extra: (n: number) => `${plural(n, 'text')} nobody reads`,
  extraWhy: (n: number) =>
    `Only a translation has ${n === 1 ? 'it' : 'them'}. If your code does not use ${n === 1 ? 'it' : 'them'}, this command removes ${n === 1 ? 'it' : 'them'}.`,
  fix: 'To fix it:',
  copy: 'Copy command',
  copied: 'Copied. Run it in your project.',
  good: (n: number) => `${n} ${n === 1 ? 'is' : 'are'} fine`,
} as const;

export const SEARCH = {
  placeholder: 'Search a text in any language',
  label: 'Search your texts',
  none: 'No text says that, in any language.',
  hits: (n: number) => plural(n, 'text'),
} as const;

export const HAND = {
  why: 'Paste this in Claude Code, Codex, Cursor or the one you use. What it writes shows up here. Studio sends nothing.',
  copy: 'Copy for your agent',
  copied: 'Copied',
  close: 'Close',
} as const;

export const ADD = {
  placeholder: 'Which language?',
  none: 'No language by that name. You can type its code, like pt-AO.',
  why: 'Studio writes the request and your agent does the work. The new language shows up here.',
} as const;

export const BILL = {
  title: (n: number, name: string) => `Translate ${plural(n, 'text')} into ${name}`,
  why: 'This calls the provider in your settings, so it sends these texts to it and it can cost money. What it writes is unread until you read it.',
  go: (n: number) => `Translate ${n}`,
  cancel: 'Not now',
  nothing: 'Nothing is missing in this language.',
  landed: (n: number) => `${plural(n, 'text')} translated, unread until you read them`,
  kept: (n: number) =>
    `${n === 1 ? 'One was' : `${n} were`} written by someone else while it ran, so ${n === 1 ? 'it keeps its text' : 'they keep their text'}`,
} as const;

export const STOPPED = {
  title: 'Studio stopped',
  why: 'Run it again and open the link it prints. Everything you saved is already in your files.',
  command: 'npx @verbaly/studio',
  copy: 'Copy command',
} as const;

// the key changes with every start: what each page without the right one says, never the word token
export const DOOR = {
  bare: {
    title: 'This address is missing its key',
    why: 'Studio is running. Its address changes each time it starts, so only you can open it. Use the link in your terminal, or start Studio again.',
  },
  old: {
    title: 'Studio started again',
    why: 'This tab has the address from before. Open the new one from your terminal, or start Studio again. Everything you saved is in your files.',
  },
  failed: 'Studio could not read your project',
} as const;

export interface Door {
  title: string;
  why: string;
}

export function doorOf(status: number, token: string, error = ''): Door {
  if (status === 401) return token ? DOOR.old : DOOR.bare;
  return { title: DOOR.failed, why: error };
}

export const TOAST = {
  undo: 'Undo',
  dismiss: 'Dismiss',
  noClipboard: 'Your browser did not let Studio write to the clipboard.',
  nothingNew: 'Nothing new: your catalogs already have every text your code uses.',
  scanOff: 'Your config does not scan your code (include: []), so there is nothing to find.',
} as const;

// what Find new text says; undefined is "nothing changed on disk", so nothing is read again
export function extractNews(result: ExtractResult): string | undefined {
  const said: string[] = [];
  if (result.found) said.push(`${plural(result.found, 'new text')} from your code`);
  if (result.replaced) {
    const one = result.replaced === 1;
    said.push(
      `${result.replaced} ${one ? 'text now reads' : 'texts now read'} as your code writes ${one ? 'it' : 'them'}`,
    );
  }
  if (result.stateProblem) said.push(`${result.stateProblem}, so drafts are not tracked`);
  return said.length > 0 ? said.join('. ') : undefined;
}
