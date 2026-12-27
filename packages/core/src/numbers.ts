import { degrade, describe, isCount, warnStyle, type Format, type Formats } from './format';
import { numberFormat } from './intl';

const numeric: Format = (value, node, ctx) => {
  const { format, arg } = node;
  // what a number is gets decided once: Intl prints NaN instead of throwing, and Number(null) is 0
  const n = value === null || value === '' ? NaN : Number(value);
  if (Number.isNaN(n))
    return degrade(value, node, ctx, `cannot format ${describe(value)} as a number`);
  // the two that need an argument, each with one as an example
  const example = !arg && { currency: 'USD', unit: 'kilometer' }[format!];
  if (example) return degrade(value, node, ctx, `needs an argument like /${example}`);
  const plain = format === 'number';
  if (plain && arg) warnStyle(node, ctx);
  try {
    // the space stands for no argument, so {d:time} and a wrong {d:time/} never share a formatter
    return numberFormat(ctx.locale, plain ? '' : format + (arg ?? ' '), () =>
      plain
        ? undefined
        : // { style: 'currency', currency: 'EUR' }, and percent reads no field of its own
          format === 'integer'
          ? { maximumFractionDigits: 0 }
          : ({ style: format, [format!]: arg } as Intl.NumberFormatOptions),
    ).format(isCount(value) ? value : n);
  } catch {
    return degrade(value, node, ctx, `does not know the ${format} "${arg}"`);
  }
};

export const numberFormats: Formats = {
  number: numeric,
  integer: numeric,
  percent: numeric,
  currency: numeric,
  unit: numeric,
};
