import { identifierName, importedName, walk, type AstNode, type NodeOf } from './ast';
import { addImports, names, styleOf, unwrapped, type Edit } from './edit';

// what hands a component its t, in the framework of the project
export interface Hook {
  name: 'useT' | 'getT';
  from: string;
}

// what a framework asks of a component before it says which one that is
export interface Where {
  client: boolean;
  async: boolean;
}

export interface Bound {
  components: string[];
  // the line as a person would write it, and the package it comes from
  line: string;
  from: string;
}

type ComponentNode = NodeOf<
  'FunctionDeclaration' | 'FunctionExpression' | 'ArrowFunctionExpression'
>;

interface Component {
  name: string;
  fn: ComponentNode;
  // inside memo() or forwardRef(), or with its type written: it cannot start to return a promise
  fixed: boolean;
}

// how React tells a component from a function; COLUMN_CELLS is a constant
const COMPONENT = /^[A-Z][A-Za-z0-9$]*$/;
const WRAPPERS = new Set(['memo', 'forwardRef']);
// what they are given runs again only when a list says so, and nobody would put t in it
const REMEMBERS = new Set(['useMemo', 'useCallback']);
const HOOK = /^use(?:[A-Z]|$)/;
// a statement that would go on with the line before it, where no semicolon ends it
const GOES_ON = /[([`+\-/]/;

// the hooks that would do there, the one to prefer first
export type HooksOf = (where: Where) => readonly Hook[];

// what is cached renders once for every visitor, whatever function around the place says it
function readsNoLanguage(edit: Edit, place: number): boolean {
  const says = (directives: string[]): boolean =>
    directives.some((directive) => /^use (?:cache|server)/.test(directive));
  let found = says(edit.directives);
  for (const statement of edit.body) {
    walk(statement, (node) => {
      if (node.type !== 'BlockStatement' || place < node.start || place >= node.end) return;
      if (says(node.directives.map((entry) => entry.value.value))) found = true;
    });
  }
  return found;
}

// the package a <Trans> written there comes from, which needs no t and no line of its own
export function transFrom(edit: Edit, place: number, hooksOf: HooksOf): string | undefined {
  if (readsNoLanguage(edit, place)) return undefined;
  const around = componentAt(edit, componentsOf(edit), place);
  const client = edit.directives.includes('use client');
  return hooksOf({ client, async: around?.fn.async ?? false })[0]?.from;
}

// brings t to every one of these texts, or changes nothing where one of them is in doubt
export function bindT(
  edit: Edit,
  places: readonly number[],
  hooksOf: HooksOf,
): { bound: Bound[]; hooks: Hook[] } | undefined {
  if (places.some((place) => readsNoLanguage(edit, place))) return undefined;
  const client = edit.directives.includes('use client');
  const all = componentsOf(edit);
  const chosen = new Map<Component, Hook>();
  for (const place of places) {
    const component = componentAt(edit, all, place);
    if (!component) return undefined;
    if (chosen.has(component)) continue;
    const hook = hooksOf({ client, async: component.fn.async }).find((each) =>
      takes(edit, component, each),
    );
    if (!hook) return undefined;
    chosen.set(component, hook);
  }
  // a page that waits and a component that does not can share a file, each with its own
  const hooks = [...new Map([...chosen.values()].map((hook) => [hook.name, hook])).values()];
  if (hooks.some((hook) => !imports(edit, hook) && names(edit, hook.name))) return undefined;
  const bound = hooks.map((hook) => {
    const components = [...chosen].filter(([, own]) => own.name === hook.name);
    const line = `const t = ${hook.name === 'getT' ? 'await getT()' : 'useT()'}`;
    for (const [{ fn }] of components) writeLine(edit, fn, line, hook);
    return { components: components.map(([{ name }]) => name), line, from: hook.from };
  });
  return { bound, hooks };
}

function componentsOf(edit: Edit): Component[] {
  const found: Component[] = [];
  const add = (name: string, value: AstNode | null | undefined, typed: boolean): void => {
    let fn = unwrapped(value);
    let fixed = typed;
    while (fn?.type === 'CallExpression' && WRAPPERS.has(calledName(fn))) {
      fn = unwrapped(fn.arguments[0]);
      fixed = true;
    }
    if (fn?.type !== 'FunctionExpression' && fn?.type !== 'ArrowFunctionExpression') return;
    const own = fn.type === 'FunctionExpression' ? identifierName(fn.id) : '';
    const as = [name, own].find((candidate) => COMPONENT.test(candidate));
    if (as) found.push({ name: as, fn, fixed: fixed || Boolean(fn.returnType) });
  };
  for (const statement of edit.body) {
    walk(statement, (node) => {
      if (node.type === 'FunctionDeclaration') {
        const name = identifierName(node.id);
        if (COMPONENT.test(name)) found.push({ name, fn: node, fixed: Boolean(node.returnType) });
      } else if (node.type === 'VariableDeclarator') {
        const { id } = node;
        add(identifierName(id), node.init, id.type === 'Identifier' && Boolean(id.typeAnnotation));
      } else if (node.type === 'ExportDefaultDeclaration') {
        add('', node.declaration, false);
      }
    });
  }
  return found;
}

// the component a text is written in, unless something on the way renders it some other time
function componentAt(edit: Edit, all: Component[], place: number): Component | undefined {
  const holds = (node: AstNode): boolean => place >= node.start && place < node.end;
  const inner = all
    .filter(({ fn }) => holds(fn.body))
    .sort((a, b) => a.fn.end - a.fn.start - (b.fn.end - b.fn.start))[0];
  if (!inner) return undefined;
  let apart = false;
  walk(inner.fn.body, (node) => {
    const held =
      node.type === 'ClassDeclaration' ||
      node.type === 'ClassExpression' ||
      (node.type === 'CallExpression' && REMEMBERS.has(calledName(node)));
    if (held && holds(node)) apart = true;
  });
  return apart ? undefined : inner;
}

// whether the line can go in this component and leave it working
function takes(edit: Edit, { name, fn, fixed }: Component, hook: Hook): boolean {
  if (fn.generator) return false;
  if (fn.body.type !== 'BlockStatement' && opening(edit, fn) === undefined) return false;
  // called and not rendered, it is part of whoever calls it, and may be called under an if
  if (edit.body.some((node) => calls(node, (called) => called === name))) return false;
  if (hook.name === 'useT') return !fn.async;
  // a Server Component that starts to wait can call no hook
  return fn.async || (!fixed && !callsHook(fn.body));
}

export function callsHook(node: AstNode): boolean {
  return calls(node, (called) => HOOK.test(called));
}

function calls(node: AstNode, is: (name: string) => boolean): boolean {
  let found = false;
  walk(node, (inner) => {
    if (inner.type === 'CallExpression' && is(calledName(inner))) found = true;
  });
  return found;
}

// memo in React.memo
function calledName({ callee }: NodeOf<'CallExpression'>): string {
  return identifierName(callee.type === 'MemberExpression' ? callee.property : callee);
}

function importsFrom(edit: Edit, from: string): NodeOf<'ImportSpecifier'>[] {
  return edit.body.flatMap((node) =>
    node.type === 'ImportDeclaration' && node.importKind !== 'type' && node.source.value === from
      ? (node.specifiers.filter(
          (spec) => spec.type === 'ImportSpecifier',
        ) as NodeOf<'ImportSpecifier'>[])
      : [],
  );
}

// a name a file brings, and the package it comes from
export interface Brought {
  name: string;
  from: string;
}

// under its own name: one brought as another is somebody else's word for it
function imports(edit: Edit, { name, from }: Brought): boolean {
  return importsFrom(edit, from).some(
    (spec) =>
      spec.importKind !== 'type' &&
      importedName(spec.imported) === name &&
      spec.local.name === name,
  );
}

// in the import the file already has from there, or in one of its own
export function importAll(edit: Edit, brought: readonly Brought[]): void {
  const lines = new Map<string, string[]>();
  for (const each of brought) {
    if (imports(edit, each)) continue;
    lines.set(each.from, [...(lines.get(each.from) ?? []), each.name]);
  }
  const own: [names: string, from: string][] = [];
  for (const [from, list] of lines) {
    const last = importsFrom(edit, from).at(-1);
    if (last) edit.s.appendLeft(last.end, `, ${list.join(', ')}`);
    else own.push([`{ ${list.join(', ')} }`, from]);
  }
  if (own.length > 0) addImports(edit, own);
}

function writeLine(edit: Edit, fn: ComponentNode, line: string, hook: Hook): void {
  const { code, s } = edit;
  const { semi } = styleOf(edit);
  if (hook.name === 'getT' && !fn.async) s.appendLeft(fn.start, 'async ');
  if (fn.body.type !== 'BlockStatement') {
    const from = opening(edit, fn)!;
    const indent = /[ \t]*/.exec(code.slice(code.lastIndexOf('\n', fn.start) + 1))![0];
    const inside = `${indent}${indent.includes('\t') ? '\t' : '  '}`;
    s.appendLeft(from, `{\n${inside}${line}${semi}\n${inside}return `);
    s.appendRight(fn.end, `${semi}\n${indent}}`);
    return;
  }
  const { directives, body, start } = fn.body;
  const after = directives.at(-1)?.end ?? start + 1;
  const first = body[0]!.start;
  const indent = /\n([ \t]*)$/.exec(code.slice(0, first))?.[1];
  // on one line with what follows it, the semicolon is what keeps them apart
  if (indent === undefined) s.appendLeft(after, ` ${line};`);
  else s.appendLeft(after, `\n${indent}${line}${semi || (GOES_ON.test(code[first]!) ? ';' : '')}`);
}

// where the value of an arrow with no braces opens, its parentheses included
function opening({ code }: Edit, fn: ComponentNode): number | undefined {
  const arrow = code.lastIndexOf('=>', fn.body.start);
  const gap = code.slice(arrow + 2, fn.body.start);
  // a comment in there could be anything
  return /^[\s(]*$/.test(gap) ? arrow + 2 + /^\s*/.exec(gap)![0].length : undefined;
}
