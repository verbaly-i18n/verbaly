import { emptyCatalog } from '../catalog/catalog';
import type { ExchangeEntry } from './exchange';

// without this mark Excel reads the file as ANSI, and every accent comes out as two letters
const BOM = '\uFEFF';

// CSV (RFC 4180); import reads columns by header name, so location round-trips inert
export function toCsv(entries: ExchangeEntry[]): string {
  return table(entries, ',');
}

// UTF-16 with tabs is what Excel opens in columns whatever list separator the country uses
export function toExcel(entries: ExchangeEntry[]): Uint8Array {
  const cells = entries.map((entry) => ({
    ...entry,
    key: asText(entry.key),
    source: safeCell(entry.source),
    target: safeCell(entry.target),
  }));
  return Buffer.from(table(cells, '\t'), 'utf16le');
}

function table(entries: ExchangeEntry[], separator: string): string {
  const rows = entries.map(({ key, source, target, location }) => [
    key,
    source,
    target,
    location?.join('; ') ?? '',
  ]);
  const lines = [['key', 'source', 'target', 'location'], ...rows].map((row) =>
    row.map((cell) => csvField(cell, separator)).join(separator),
  );
  return `${BOM}${[...lines, ''].join('\r\n')}`;
}

function csvField(text: string, separator: string): string {
  return text.includes(separator) || /["\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

// Excel saves what it shows: a key like -Ab3dE4f came back as #NAME?, 1/2 as 1-Feb and 007 as 7
const REREAD = /^[-=+@(]|^(?=.*\d).{1,40}$/;
// and it writes in capitals what its own language says for true and false
const BOOLEANS = new Set(
  (
    'true false verdadero falso verdadeiro vrai faux wahr falsch vero waar onwaar sant falskt ' +
    'sand falsk usann tosi epätosi prawda fałsz pravda nepravda igaz hamis doğru yanlış истина ложь'
  ).split(' '),
);

function safeCell(text: string): string {
  return REREAD.test(text) || BOOLEANS.has(text.toLowerCase()) ? asText(text) : text;
}

// a formula that is only a text: Excel shows it, and saves it, exactly as written
function asText(text: string): string {
  // a text inside a formula ends at 255 characters, so a longer one is joined from pieces
  const pieces = text.match(/[^]{1,120}/gu) ?? [''];
  return `=${pieces.map((piece) => `"${piece.replace(/"/g, '""')}"`).join('&')}`;
}

const AS_TEXT = /^="(?:[^"]|"")*"(?:&"(?:[^"]|"")*")*$/;

function fromText(cell: string): string {
  if (!AS_TEXT.test(cell)) return cell;
  const pieces = cell.matchAll(/"((?:[^"]|"")*)"/g);
  return Array.from(pieces, ([, piece]) => piece!.replace(/""/g, '"')).join('');
}

export function parseCsv(content: string): {
  entries: Record<string, string>;
  sources: Record<string, string>;
} {
  const rows = csvRows(content, csvSeparator(content));
  const header = rows[0]?.map((cell) => cell.trim().toLowerCase()) ?? [];
  const keyCol = header.indexOf('key');
  const targetCol = header.indexOf('target');
  const sourceCol = header.indexOf('source');
  if (keyCol === -1 || targetCol === -1) {
    throw new Error('[verbaly] CSV needs a header row with "key" and "target" columns');
  }
  const entries = emptyCatalog();
  const sources = emptyCatalog();
  for (const cells of rows.slice(1)) {
    // our file for Excel, still as we wrote it: every key there is a text formula, and only there
    const row = AS_TEXT.test(cells[keyCol] ?? '') ? cells.map(fromText) : cells;
    const key = row[keyCol];
    if (!key) continue;
    entries[key] = row[targetCol] ?? '';
    const source = sourceCol === -1 ? undefined : row[sourceCol];
    if (source) sources[key] = source;
  }
  return { entries, sources };
}

// a spreadsheet saves with the list separator of its region: ; where the comma marks decimals
function csvSeparator(content: string): string {
  let quoted = false;
  const seen = new Set<string>();
  for (const char of content) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === '\n' || char === '\r')) break;
    else if (!quoted) seen.add(char);
  }
  return seen.has(',') ? ',' : seen.has(';') ? ';' : seen.has('\t') ? '\t' : ',';
}

function csvRows(content: string, separator: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < content.length; i++) {
    const char = content[i]!;
    if (quoted) {
      if (char === '"') {
        if (content[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += char;
      }
    } else if (char === '"') {
      quoted = true;
    } else if (char === separator) {
      row.push(field);
      field = '';
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && content[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
    } else {
      field += char;
    }
  }
  row.push(field);
  if (row.some((cell) => cell !== '')) rows.push(row);
  return rows;
}
