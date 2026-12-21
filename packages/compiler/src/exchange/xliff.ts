import { emptyCatalog } from '../catalog/catalog';
import { escapeXml, inlineToMessage, messageToInline } from './inline';
import { decodeEntities, readAttributes, TAG_REST } from '../util/markup';
import type { ExchangeEntry } from './exchange';

// XLIFF 2.0 (writes) / 2.0 + 1.2 (reads); params/tags travel as <ph>/<pc> inline codes
export function toXliff(sourceLocale: string, locale: string, entries: ExchangeEntry[]): string {
  const units = entries
    .map(({ key, source, target, location }) =>
      [
        `    <unit id="${escapeXml(key)}">`,
        ...(location?.length
          ? [
              '      <notes>',
              ...location.map(
                (file) => `        <note category="location">${escapeXml(file)}</note>`,
              ),
              '      </notes>',
            ]
          : []),
        `      <segment state="${target ? 'translated' : 'initial'}">`,
        `        <source>${messageToInline(source)}</source>`,
        `        <target>${messageToInline(target)}</target>`,
        '      </segment>',
        '    </unit>',
      ].join('\n'),
    )
    .join('\n');
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<xliff xmlns="urn:oasis:names:tc:xliff:document:2.0" version="2.0" srcLang="${escapeXml(sourceLocale)}" trgLang="${escapeXml(locale)}">`,
    `  <file id="verbaly" original="${escapeXml(`${locale}.json`)}" canResegment="no">`,
    units,
    '  </file>',
    '</xliff>',
    '',
  ].join('\n');
}

const UNIT = `<(?:trans-)?unit\\b(${TAG_REST})>([\\s\\S]*?)</(?:trans-)?unit>`;
// what a translation memory offers sits in the unit too, with a <target> nobody chose
const SUGGESTIONS = new RegExp(
  `<((?:[\\w.-]+:)?matches|alt-trans)\\b${TAG_REST}>[\\s\\S]*?</\\1\\s*>`,
  'g',
);
// 2.0 lets a tool split a unit: the text is every segment, with the spaces kept between them
const PART = new RegExp(`<(segment|ignorable)\\b(${TAG_REST})>([\\s\\S]*?)</\\1\\s*>`, 'g');
const elementOf = (name: string): RegExp =>
  new RegExp(`<${name}\\b(?:(${TAG_REST})/>|(${TAG_REST})>([\\s\\S]*?)</${name}\\s*>)`);
const TARGET = elementOf('target');
const SOURCE = elementOf('source');
// a tool copies the source and says so with these; initial is ours, and a hand leaves it there
const UNTOUCHED = new Set(['new', 'needs-translation']);

// the first start tag of that name: 2.0 names the language on <xliff>, 1.2 on <file>
function tagAttribute(content: string, tag: string, name: string): string | undefined {
  const open = new RegExp(`<${tag}\\b(${TAG_REST})>`).exec(content);
  return (open && readAttributes(open[1]!).get(name)?.value) || undefined;
}

interface Part {
  source?: string;
  target?: string;
  // it has some text, whether or not that text is a translation
  written: boolean;
  order: number;
}

// one stretch of a unit, and undefined as its target while nobody has translated it
function readPart(body: string, attributes: string, spaces: boolean, order: number): Part {
  const [from, to] = [SOURCE.exec(body), TARGET.exec(body)];
  const source = from ? messageOf(from[3]) : undefined;
  const text = to ? messageOf(to[3]) : undefined;
  if (spaces) return { source, target: text ?? source, written: false, order };
  const on = readAttributes(to?.[1] ?? to?.[2] ?? '');
  const state = readAttributes(attributes).get('state')?.value ?? on.get('state')?.value;
  const written = Boolean(text?.trim());
  const copied = text === source && UNTOUCHED.has(state ?? '');
  const target = written && !copied ? text : undefined;
  return { source, target, written, order: Number(on.get('order')?.value) || order };
}

function readUnit(body: string): { source?: string; target: string; unfinished: boolean } {
  const unit = body.replace(SUGGESTIONS, '');
  const parts = [...unit.matchAll(PART)].map(([, tag, attributes, inner], at) =>
    readPart(inner!, attributes!, tag === 'ignorable', at + 1),
  );
  // 1.2 has no segments: the unit is its one part
  if (parts.length === 0) parts.push(readPart(unit, '', false, 1));
  const source = parts.map((part) => part.source ?? '').join('') || undefined;
  // half a message is no translation: the visitor would read the end of it in no language
  if (parts.some((part) => part.target === undefined && part.source?.trim())) {
    return { source, target: '', unfinished: parts.some((part) => part.written) };
  }
  const ordered = [...parts].sort((a, b) => a.order - b.order);
  return { source, target: ordered.map((part) => part.target ?? '').join(''), unfinished: false };
}

export function parseXliff(content: string): {
  locale?: string;
  entries: Record<string, string>;
  sources: Record<string, string>;
  // units with some text the file itself says is not a finished translation
  unfinished: string[];
} {
  const head = (name: string): string | undefined =>
    tagAttribute(content, 'xliff', name) ?? tagAttribute(content, 'file', name);
  const locale = head('trgLang') ?? head('target-language');
  const entries = emptyCatalog();
  const sources = emptyCatalog();
  const unfinished: string[] = [];
  for (const match of content.matchAll(new RegExp(UNIT, 'g'))) {
    const id = readAttributes(match[1]!).get('id')?.value;
    if (!id) continue;
    const key = decodeEntities(id);
    const unit = readUnit(match[2]!);
    entries[key] = unit.target;
    if (unit.source !== undefined) sources[key] = unit.source;
    if (unit.unfinished) unfinished.push(key);
  }
  return { locale, entries, sources, unfinished };
}

function messageOf(text = ''): string {
  return inlineToMessage(text.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'));
}
