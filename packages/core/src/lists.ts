import { autoFormat, degrade, type Formats } from './format';
import { listFormat } from './intl';

export const listFormats: Formats = {
  list(value, node, ctx) {
    if (!Array.isArray(value)) return degrade(value, node, ctx, 'needs an array');
    const { arg } = node;
    const type = arg === 'or' ? 'disjunction' : arg === 'unit' ? 'unit' : 'conjunction';
    return listFormat(ctx.locale, type, () => ({ type })).format(
      value.map((item) => autoFormat(item, ctx)),
    );
  },
};
