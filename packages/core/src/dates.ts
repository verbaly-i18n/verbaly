import { degrade, describe, warnStyle, type Format, type Formats, type Place } from './format';
import { dateTimeFormat } from './intl';

// a day, a clock, an offset and a zone: the parts an ISO text and a Temporal object write
const ISO = /^(\d{4}-\d\d-\d\d)?[T ]?(\d\d:[\d:.]+)?(Z|[+-][\d:]+)?(?:\[([^=\]]+)])?(\[.*)?$/;

// a date, or its clock, as text: undefined where the value holds none, or the style is unknown
function writeDate(
  value: unknown,
  { locale, timeZone }: Place,
  format: string,
  style?: string,
): string | undefined {
  const clock = format === 'time';
  let at = value;
  try {
    if (typeof value !== 'number' && !(value instanceof Date)) {
      const text = String(value);
      const parts = ISO.exec(text);
      if (parts) {
        const [, day, time, offset, own] = parts;
        if (!(clock ? time : day)) return;
        at = Date.parse(
          offset ? text.split('[')[0]! : `${day ?? '1970-01-01'}T${time ?? '00:00'}Z`,
        );
        // with no offset it is what a calendar or a clock shows, the same one for whoever reads it
        timeZone = offset ? (own ?? timeZone) : 'UTC';
        // and these two styles would name a zone it never had
        if (!offset && clock && /^(long|full)$/.test(style!)) style = 'medium';
      } else if (typeof value === 'string') {
        at = Date.parse(text);
        // Date reads it in the zone it names, a month alone in UTC and any other in the device's
        if (!/[A-Z]{3}|:[\d.]+ ?[+-]/.test(text))
          timeZone = /^\d{4}-\d\d$/.test(text) ? 'UTC' : undefined;
      }
    }
    // the instant of a Date, and of the date object of a library: null and a list have none
    at = (at as object | null)?.valueOf();
    if (typeof at !== 'number') return;
    return dateTimeFormat(
      locale,
      format + (style ?? ' ') + (timeZone ?? ''),
      () =>
        (clock
          ? { timeStyle: style ?? 'short', timeZone }
          : { dateStyle: style, timeZone }) as Intl.DateTimeFormatOptions,
    ).format(at);
  } catch {
    return;
  }
}

const dated: Format = (value, node, ctx) => {
  let text = writeDate(value, ctx, node.format!, node.arg);
  if (!text) {
    // a style it cannot read still renders the date, as a number does
    text = writeDate(value, ctx, node.format!);
    if (text) warnStyle(node, ctx);
  }
  return text ?? degrade(value, node, ctx, `cannot format ${describe(value)}`);
};

export const dateFormats: Formats = { date: dated, time: dated };
