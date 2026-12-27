import { relativeTimeFormat } from './intl';
import type { Formatter } from './types';
import { warnOnce } from './warn';

// seconds per unit, and from how many it is picked: where the one below would round up into it
const REL_UNITS: [Intl.RelativeTimeFormatUnit, number, number][] = [
  ['year', 31536000, 29808000],
  ['month', 2592000, 2592000],
  ['week', 604800, 561600],
  ['day', 86400, 84600],
  ['hour', 3600, 3570],
  ['minute', 60, 59.5],
  ['second', 1, 0],
];

// the type and never the value (the warn set must stay bounded); only number|Date reaches here
function describe(value: unknown): string {
  if (!(value instanceof Date)) return `a ${typeof value}`;
  return Number.isNaN(value.getTime()) ? 'an invalid Date' : 'a Date';
}

function epochOf(value: unknown): number | undefined {
  return (value as { epochMilliseconds?: number } | null)?.epochMilliseconds;
}

// the one format that ships only where a message asks for it: most apps never do
export const relativeFormatter: Formatter = (value, locale, arg, info) => {
  const where = info?.key ? ` in "${info.key}"` : '';
  const degrade = (problem: string): string => {
    warnOnce(`{${info?.param ?? '…'}:relative}${where} ${problem}`);
    return String(value);
  };

  if (typeof value === 'number' && !arg) return degrade('needs an argument like /day');
  // a Date, or the two Temporal types that are an instant
  const at = value instanceof Date ? value.getTime() : epochOf(value);
  if (typeof value !== 'number' && at === undefined) return degrade('needs a number or a Date');

  try {
    const fmt = relativeTimeFormat(locale, '', () => ({ numeric: 'auto' }));
    if (typeof value === 'number') return fmt.format(value, arg as Intl.RelativeTimeFormatUnit);
    const diffSec = (at! - Date.now()) / 1000;
    const [unit, per] = REL_UNITS.find(([name, , from]) =>
      arg ? name === arg : Math.abs(diffSec) >= from,
    )!;
    return fmt.format(Math.round(diffSec / per), unit);
  } catch {
    // an invalid Date and a unit off the table both land here, so the warn names the two suspects
    return degrade(`cannot format ${describe(value)} as "${arg}"`);
  }
};
