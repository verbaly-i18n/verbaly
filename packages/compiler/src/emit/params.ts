import { parse, parseIcu, type MessageNode } from 'verbaly';
import { EXACT, PLURAL_CATEGORIES } from '../gate/validate';

export type ParamType = 'number' | 'string' | 'date' | 'time' | 'unknown';

const NUMBER_FORMATS = new Set(['number', 'integer', 'percent', 'currency']);

const DATE = "import('verbaly').DateValue";
const TIME = "import('verbaly').TimeValue";

export function collectParams(message: string): Map<string, Set<ParamType>> {
  const out = new Map<string, Set<ParamType>>();
  // with no parser an ICU message is one text node, so its params would be typed as none at all
  visit(parse(message, parseIcu), out);
  return out;
}

function visit(nodes: MessageNode[], out: Map<string, Set<ParamType>>): void {
  for (const node of nodes) {
    if (node.kind !== 'param') continue;
    const types = out.get(node.name) ?? new Set<ParamType>();
    out.set(node.name, types);

    if (node.variants) {
      for (const [key, body] of node.variants) {
        if (PLURAL_CATEGORIES.has(key) || EXACT.test(key)) types.add('number');
        else if (key !== 'other') types.add('string');
        visit(body, out);
      }
      // only other: a language with one plural form writes its count this way, and so does a select
      if (types.size === 0) types.add('number').add('string');
    } else if (node.format && NUMBER_FORMATS.has(node.format)) {
      types.add('number');
    } else if (node.format === 'date' || node.format === 'time') {
      types.add(node.format);
    } else {
      types.add('unknown');
    }
  }
}

export function renderParamType(types: Set<ParamType>): string {
  if (types.has('unknown') || types.size === 0) return 'unknown';
  const members = new Set<string>();
  if (types.has('number')) members.add('number');
  if (types.has('string')) members.add('string');
  // one value written both ways has to hold a day and a clock
  const dates = [types.has('date') && DATE, types.has('time') && TIME].filter(Boolean);
  if (dates.length > 0) members.add(dates.join(' & '));
  return [...members].join(' | ');
}
