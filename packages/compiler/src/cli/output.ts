import { styleText } from 'node:util';
import { lockNews } from '../catalog/lock';
import type { ResolvedConfig } from '../config/config';
import { formatFinding } from '../gate/findings';
import { DRAFTS_WAIT } from '../gate/report';

const SIGNS = { '✓': 'green', '✗': 'red', '⚠': 'yellow' } as const;

// color repeats what a sign or a word already says, and only for a person at a terminal
export function paint(text: string, stream: NodeJS.WriteStream, failed = false): string {
  const color = (format: Parameters<typeof styleText>[0], part: string): string =>
    styleText(format, part, { stream });
  const line = (said: string): string => {
    const [, prefix = '', rest = ''] = /^(\[verbaly\] )?(.*)$/s.exec(said)!;
    const head = prefix && color('dim', prefix);
    if (prefix && failed) return head + color('red', rest);
    // a sign opens the line or ends it; one in the middle is somebody's own text
    const signed = rest.replace(/^( *)([✓✗⚠])(?= )|(?<= )(✓)$/u, (_, gap, first, last) => {
      const sign = (first ?? last) as keyof typeof SIGNS;
      return (gap ?? '') + color(SIGNS[sign], sign);
    });
    // the text you wrote is there to find the key, and the key is what you came for
    return (
      head +
      signed.replace(/^( {2}\[[^\]]+\] \S+: )(".*")$/, (_, at, quoted) => {
        return at + color('dim', quoted);
      })
    );
  };
  return text.split('\n').map(line).join('\n');
}

// what a command prints goes through these three; a file another program reads never does
export const say = (text: string): void => console.log(paint(text, process.stdout));
export const warn = (text: string): void => console.warn(paint(text, process.stderr));
export const fail = (text: string): void => console.error(paint(text, process.stderr, true));

// a write that brought the lock into being is said once, where it happened
export function sayLockNews(cfg: ResolvedConfig, before: string | undefined): void {
  const news = lockNews(cfg, before);
  if (news) say(`  ${formatFinding({ kind: 'lock', ...news }, cfg.root)}`);
}

// the cycle ends in somebody reading, so what saved the drafts says where
export function sayDraftsNext(cfg: ResolvedConfig): void {
  say(
    cfg.review === 'agent'
      ? '[verbaly] drafts: this project lets an agent approve what it read again, with `npx verbaly review <keys> --locale <language> --approve --agent`'
      : `[verbaly] drafts: ${DRAFTS_WAIT}`,
  );
}

export function byLocale(entries: { locale: string; key: string }[]): [string, string[]][] {
  const out = new Map<string, string[]>();
  for (const { locale, key } of entries) {
    const keys = out.get(locale);
    if (keys) keys.push(key);
    else out.set(locale, [key]);
  }
  return [...out];
}
