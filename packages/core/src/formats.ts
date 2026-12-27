import { dateFormats } from './dates';
import type { Formats } from './format';
import { listFormats } from './lists';
import { numberFormats } from './numbers';
import { relativeFormatter } from './relative';

// every format there is, for a page that meets one no message had when it was built
export const formats: Formats = {
  ...numberFormats,
  ...dateFormats,
  ...listFormats,
  relative: (value, { name, arg }, { locale, key }) =>
    relativeFormatter(value, locale, arg, { param: name, key }),
};
