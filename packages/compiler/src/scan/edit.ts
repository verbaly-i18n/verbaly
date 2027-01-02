import { writeFileSync } from 'node:fs';
import MagicString from 'magic-string';
import { identifierName, parseModule, walk, type AstNode, type NodeOf } from './ast';
import { withLineEndings } from '../util/eol';

// false for a file it could not write, or one nobody could edit: either way a person has it to do
export function save(path: string, next: string | undefined, before?: string): boolean {
  if (next === undefined) return false;
  try {
    writeFileSync(path, withLineEndings(next, before));
    return true;
  } catch {
    return false;
  }
}

// a script being edited in place, in the hand it is written in
export interface Edit {
  code: string;
  body: AstNode[];
  // 'use client' and the like, wherever a comment put them, and where the last one ends
  directives: string[];
  head: number;
  s: MagicString;
}

// nothing for a file the parser had to recover from: an edit there would land anywhere
export function openEdit(code: string, jsx = false): Edit | undefined {
  try {
    return editOf(parseModule(code, jsx), code, new MagicString(code));
  } catch {
    return undefined;
  }
}

// the same for a file somebody already read, and may already be writing in
export function editOf(file: NodeOf<'File'>, code: string, s: MagicString): Edit | undefined {
  if ((file as { errors?: unknown[] }).errors?.length) return undefined;
  const { body, directives } = file.program;
  return {
    code,
    body: body as AstNode[],
    directives: directives.map((entry) => entry.value.value),
    head: directives.at(-1)?.end ?? 0,
    s,
  };
}

// how many times the code says a name, its import and its declaration among them
export function times(edit: Edit, name: string, withLabels = true): number {
  let count = 0;
  const labels = new Set<AstNode>();
  for (const node of edit.body) {
    walk(node, (inner) => {
      const label = withLabels ? undefined : labelOf(inner);
      if (label) labels.add(label);
      const named = inner.type === 'Identifier' || inner.type === 'JSXIdentifier';
      if (named && inner.name === name && !labels.has(inner)) count++;
    });
  }
  return count;
}

// the locale of { locale: 'en_US' }, of page.locale and of <Map locale>: a label, not a name
function labelOf(node: AstNode): AstNode | undefined {
  switch (node.type) {
    case 'ObjectProperty':
    case 'ObjectMethod':
    case 'ClassProperty':
    case 'ClassMethod':
    case 'TSPropertySignature':
    case 'TSMethodSignature':
      return node.computed ? undefined : node.key;
    case 'MemberExpression':
    case 'OptionalMemberExpression':
      return node.computed ? undefined : node.property;
    case 'JSXMemberExpression':
      return node.property;
    case 'JSXAttribute':
      return node.name;
    default:
      return undefined;
  }
}

export function names(edit: Edit, name: string): boolean {
  return times(edit, name) > 0;
}

// the name stands for something here, so a second one would hide it or be it
export function inUse(edit: Edit, name: string): boolean {
  return times(edit, name, false) > 0;
}

export type Use = 'used' | 'imported' | 'none';

// what a script does with a package: a name in a comment is nothing, and an import alone is not use
export function useOf(edit: Edit, pkg: string): Use {
  const ours = (value: string): boolean => value === pkg || value.startsWith(`${pkg}/`);
  let use: Use = 'none';
  for (const node of edit.body) {
    if (node.type === 'ImportDeclaration') {
      if (!ours(node.source.value)) continue;
      // an import says its name once, or twice when it says what it was called there
      const used = node.specifiers.some(
        ({ local, ...rest }) =>
          times(edit, local.name) >
          ('imported' in rest && identifierName(rest.imported) === local.name ? 2 : 1),
      );
      if (used) return 'used';
      use = 'imported';
      continue;
    }
    let said = false;
    walk(node, (inner) => {
      if (inner.type === 'StringLiteral' && ours(inner.value)) said = true;
    });
    if (said) return 'used';
  }
  return use;
}

// the quotes and the semicolons the file already uses, read in its last import
export function styleOf(edit: Edit): { last?: AstNode; quote: string; semi: string } {
  const last = edit.body.filter((node) => node.type === 'ImportDeclaration').at(-1);
  return {
    last,
    quote: last && edit.code[last.source.start] === '"' ? '"' : "'",
    semi: last && edit.code[last.end - 1] !== ';' ? '' : ';',
  };
}

// after the last import, or after 'use client', which is one only while nothing goes before it
export function addImports(edit: Edit, lines: [names: string, from: string][]): void {
  const { last, quote, semi } = styleOf(edit);
  const text = lines
    .map(([what, from]) => `import ${what} from ${quote}${from}${quote}${semi}`)
    .join('\n');
  if (last) edit.s.appendLeft(last.end, `\n${text}`);
  else if (edit.head > 0) edit.s.appendLeft(edit.head, `\n\n${text}`);
  else edit.s.prepend(`${text}\n\n`);
}

export function unwrapped(node: AstNode | null | undefined): AstNode | undefined {
  let inner = node ?? undefined;
  while (
    inner?.type === 'TSSatisfiesExpression' ||
    inner?.type === 'TSAsExpression' ||
    inner?.type === 'ParenthesizedExpression'
  ) {
    inner = inner.expression;
  }
  return inner;
}

// what the file exports: export default …, or module.exports = …
export function exported(edit: Edit): AstNode | undefined {
  for (const node of edit.body) {
    if (node.type === 'ExportDefaultDeclaration') return node.declaration;
    if (node.type !== 'ExpressionStatement') continue;
    const { expression } = node;
    if (
      expression.type === 'AssignmentExpression' &&
      edit.code.slice(expression.left.start, expression.left.end) === 'module.exports'
    ) {
      return expression.right;
    }
  }
  return undefined;
}

// the object a config comes down to, or nothing when it takes running it to know
export function configObject(
  edit: Edit,
  node: AstNode | undefined,
): NodeOf<'ObjectExpression'> | undefined {
  const at = unwrapped(node);
  switch (at?.type) {
    case 'ObjectExpression':
      return at;
    case 'CallExpression':
      return at.callee.type === 'Identifier' && at.callee.name.startsWith('define')
        ? configObject(edit, at.arguments[0])
        : undefined;
    case 'ArrowFunctionExpression':
    case 'FunctionExpression': {
      if (at.body.type !== 'BlockStatement') return configObject(edit, at.body);
      const returns: AstNode[] = [];
      walk(at.body, (inner) => {
        if (inner.type === 'ReturnStatement') returns.push(inner);
      });
      const only = returns.length === 1 ? returns[0] : undefined;
      return only?.type === 'ReturnStatement' ? configObject(edit, only.argument!) : undefined;
    }
    case 'Identifier': {
      // said again anywhere else, it may be changed after it is written
      if (times(edit, at.name) > 2) return undefined;
      for (const statement of edit.body) {
        if (statement.type !== 'VariableDeclaration' || statement.kind !== 'const') continue;
        for (const { id, init } of statement.declarations) {
          if (id.type === 'Identifier' && id.name === at.name) return configObject(edit, init!);
        }
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

// first in the list, the list itself when the config has none; false where it is not a plain list
export function addToList(
  edit: Edit,
  object: NodeOf<'ObjectExpression'>,
  list: string,
  item: string,
): boolean {
  // a name put together when it runs may be this one
  if (object.properties.some((entry) => entry.type !== 'SpreadElement' && entry.computed)) {
    return false;
  }
  // a spread after it, or with no list of ours, may bring another one
  const spread = object.properties.map((property) => property.type).lastIndexOf('SpreadElement');
  const at = object.properties.findIndex(
    (property) =>
      property.type !== 'SpreadElement' &&
      (property.key.type === 'StringLiteral'
        ? property.key.value
        : identifierName(property.key)) === list,
  );
  if (spread > at) return false;
  const property = object.properties[at];
  if (property) {
    if (property.type !== 'ObjectProperty' || property.value.type !== 'ArrayExpression') {
      return false;
    }
    insertFirst(edit, property.value.start, property.value.elements[0] ?? undefined, item);
    return true;
  }
  insertFirst(edit, object.start, object.properties[0], `${list}: [${item}]`);
  return true;
}

// right after the bracket, so a comment stays with what it is about, on a line of its own if any is
function insertFirst(edit: Edit, open: number, first: AstNode | undefined, item: string): void {
  const { code, s } = edit;
  const rest = code.slice(
    open + 1,
    first?.start ?? code.indexOf(code[open] === '[' ? ']' : '}', open),
  );
  const line = /\n([ \t]*)\S/.exec(first ? code.slice(open, first.start + 1) : rest);
  const comma = first || rest.trim() ? ',' : '';
  if (line) s.appendLeft(open + 1, `\n${line[1]}${item}${comma}`);
  else if (code[open] === '[') s.appendLeft(open + 1, `${item}${comma}${first ? ' ' : ''}`);
  else s.appendLeft(open + 1, ` ${item}${comma}${rest ? '' : ' '}`);
}
