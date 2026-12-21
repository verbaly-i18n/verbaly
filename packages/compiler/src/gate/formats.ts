import type { MessageNode, ParamNode } from 'verbaly';
import { isIcu } from '../util/icu';
import type { StructureIssue } from './validate';

const FORMATS = [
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
const LISTS = new Set(['and', 'or', 'unit']);
// what the two formats that do nothing alone ask for
const EXAMPLES: Record<string, string> = { currency: 'currency/USD', unit: 'unit/kilometer' };

const warning = (message: string): StructureIssue => ({ severity: 'warning', message });

// a param that carries a format: a variant block reads none
function formatted(nodes: MessageNode[], out: ParamNode[] = []): ParamNode[] {
  for (const node of nodes) {
    if (node.kind !== 'param') continue;
    if (node.variants) for (const [, body] of node.variants) formatted(body, out);
    else if (node.format) out.push(node);
  }
  return out;
}

// one letter lost, added, changed or swapped: what a slip of the hand is
function slip(a: string, b: string): boolean {
  let at = 0;
  while (at < a.length && a[at] === b[at]) at += 1;
  const [x, y] = [a.slice(at), b.slice(at)];
  if (x.slice(1) === y || x === y.slice(1) || x.slice(1) === y.slice(1)) return true;
  return x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2);
}

// asked of Intl and never of a list of ours: what it takes here is what it takes on the page
function intlTakes(format: string, arg: string): boolean {
  try {
    if (format === 'currency') new Intl.NumberFormat('en', { style: format, currency: arg });
    if (format === 'unit') new Intl.NumberFormat('en', { style: format, unit: arg });
    if (format === 'relative') {
      new Intl.RelativeTimeFormat('en').format(0, arg as Intl.RelativeTimeFormatUnit);
    }
    if (format === 'date' || format === 'time') {
      new Intl.DateTimeFormat('en', { dateStyle: arg as Intl.DateTimeFormatOptions['dateStyle'] });
    }
    return format === 'list' ? LISTS.has(arg) : format !== 'number';
  } catch {
    return false;
  }
}

const known = new Map<string, string | undefined>();

function problemOf(format: string, arg: string | undefined): string | undefined {
  const id = `${format}/${arg ?? ''}`;
  if (known.has(id)) return known.get(id);
  let problem: string | undefined;
  if (!FORMATS.includes(format)) {
    // any other name can be a formatter of the project, which only its app knows
    const near = FORMATS.find((name) => name === format.toLowerCase() || slip(format, name));
    if (near) problem = `is not a format of Verbaly (did you mean ${near}?)`;
  } else if (!arg) {
    if (EXAMPLES[format]) problem = `needs an argument, like ${EXAMPLES[format]}`;
  } else if (!intlTakes(format, arg)) {
    problem = `does not know "${arg}"`;
  }
  known.set(id, problem);
  return problem;
}

// the param as its message writes it, so a search in the catalog finds it
function written({ name, format, arg }: ParamNode, icu: boolean): string {
  if (!icu) return `{${name}:${format}${arg ? `/${arg}` : ''}}`;
  const type = /^(?:date|time|number)$/.test(format!) ? [format] : ['number', format];
  return `{${[name, ...type, ...(arg ? [arg] : [])].join(', ')}}`;
}

const OURS_IN_ICU = /(?:^|[^{])(\{\s*[a-zA-Z0-9_]+\s*:\s*[a-zA-Z][^{}|]*\})/g;

// a format that would show the raw value: it renders, so it is a warning
export function formatIssues(message: string, nodes: MessageNode[]): StructureIssue[] {
  const icu = isIcu(message);
  const issues: StructureIssue[] = [];
  const said = new Set<string>();
  for (const node of formatted(nodes)) {
    const problem = problemOf(node.format!, node.arg);
    const at = written(node, icu);
    if (!problem || said.has(at)) continue;
    said.add(at);
    issues.push(
      warning(
        `${at} ${problem}, so the value shows as it is unless your app has its own "${node.format}" formatter`,
      ),
    );
  }
  if (icu) {
    for (const [, block] of message.matchAll(OURS_IN_ICU)) {
      issues.push(
        warning(
          `${block} is written in the syntax of Verbaly inside an ICU message, so its format is ignored`,
        ),
      );
    }
  }
  return issues;
}

// two ways to write one format are one: a plain number is what no format gives
function formatsOf(nodes: MessageNode[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const { name, format, arg } of formatted(nodes)) {
    if (format === 'number' && !arg) continue;
    const style =
      format === 'currency' ? arg?.toUpperCase() : (arg ?? (format === 'time' && 'short'));
    const id = style ? `${format}/${style}` : format!;
    const seen = out.get(name);
    if (seen) seen.add(id);
    else out.set(name, new Set([id]));
  }
  return out;
}

const MONEY = 'currency/';
const money = (formats: Iterable<string>): string[] =>
  [...formats].filter((id) => id.startsWith(MONEY)).map((id) => id.slice(MONEY.length));
const both = (items: Iterable<string>): string => [...items].join(' and ');

// another currency is another price, and no reader can tell; any other change only looks different
export function comparedFormats(
  source: MessageNode[],
  translated: MessageNode[],
  // the params both sides have: a lost one is somebody else's to say
  shared: (name: string) => boolean,
): StructureIssue[] {
  const issues: StructureIssue[] = [];
  const [from, to] = [formatsOf(source), formatsOf(translated)];
  for (const name of new Set([...from.keys(), ...to.keys()])) {
    if (!shared(name)) continue;
    const asked = from.get(name) ?? new Set<string>();
    const shown = to.get(name) ?? new Set<string>();
    const [due, paid] = [money(asked), money(shown)];
    const wrong = paid.filter((code) => !due.includes(code));
    if (wrong.length > 0) {
      const said = due.length > 0 ? `in ${both(due)}` : 'names no currency';
      issues.push({
        severity: due.length > 0 ? 'error' : 'warning',
        message: `the translation shows {${name}} in ${both(wrong)}, and the source ${said}`,
      });
      continue;
    }
    const lost = [...asked].filter((id) => !shown.has(id));
    if (lost.length === 0) continue;
    const instead = [...shown].filter((id) => !asked.has(id));
    issues.push(
      warning(
        instead.length > 0
          ? `the translation shows {${name}} as ${both(instead)}, and the source as ${both(lost)}`
          : `the translation shows {${name}} without the format of the source (${both(lost)})`,
      ),
    );
  }
  return issues;
}
