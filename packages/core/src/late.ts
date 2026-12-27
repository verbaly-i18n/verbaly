import type { Format, Formats } from './format';
import { warnOnce } from './warn';

const NAMES = [
  'number',
  'integer',
  'percent',
  'currency',
  'unit',
  'date',
  'time',
  'list',
  'relative',
];

// a text can arrive after the build with a format no message had: the first one brings them all
export function lateFormats(
  carried: Formats,
  load: () => Promise<{ formats: Formats }>,
  repaint: () => void,
): Formats {
  const table: Formats = Object.assign(Object.create(null), carried);
  let asked: Promise<void> | undefined;
  // as with a catalog on its way, the value shows as text until the page repaints
  const late: Format = (value) => {
    asked ??= load().then(
      ({ formats }) => {
        Object.assign(table, formats);
        repaint();
      },
      () => warnOnce('failed to load the formats this page left out'),
    );
    return String(value);
  };
  for (const name of NAMES) table[name] ??= late;
  return table;
}
