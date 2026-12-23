import { FUNCTIONS, identifierName, staticString, walk, type AstNode, type NodeOf } from './ast';

// a group of keys a file reads through scoped(t, prefix)
export interface Scope {
  // none when only the running app knows it: an import, a value from data
  prefix?: string;
  // any key of the group may be read: one comes from data, or the scope leaves the file
  open?: true;
  // what a scope with no known prefix is asked for
  asks?: string[];
}

// a scope an SFC's script declares and its markup calls
export interface NamedScope {
  name: string;
  prefix?: string;
}

export interface ScopeReads {
  scopes: Scope[];
  // the whole keys, as t would be asked for them
  keys: string[];
  // the ones declared at the top, which is what the markup of a component sees
  named: NamedScope[];
  // the call is on a scope, so its key is not one of the catalog's
  owns(call: NodeOf<'CallExpression'>): boolean;
}

export const SCOPED = 'scoped';

export const BLOCKS: ReadonlySet<string> = new Set([
  'BlockStatement',
  'CatchClause',
  'ForStatement',
  'ForInStatement',
  'ForOfStatement',
  'SwitchStatement',
]);

// what keeps a scope between renders: useMemo(() => scoped(…), [t]) and $derived(scoped(…))
const KEEPERS = new Set(['useMemo', '$derived']);

interface Binding {
  within: AstNode;
  scope?: Scope;
  // the text of a const, which is how a shared prefix is often written
  text?: string;
}

// the scoped(…) a value comes from, through what only keeps it
export function scopedCall(
  node: AstNode | null | undefined,
  locals: ReadonlySet<string>,
): NodeOf<'CallExpression'> | undefined {
  if (node?.type !== 'CallExpression') return undefined;
  const callee = identifierName(node.callee);
  if (locals.has(callee)) return node;
  if (!KEEPERS.has(callee)) return undefined;
  const kept = node.arguments[0];
  const arrow = kept?.type === 'ArrowFunctionExpression' && kept.body.type !== 'BlockStatement';
  return scopedCall(arrow ? kept.body : kept, locals);
}

// every name is resolved to the nearest binding, so a param called like a scope is not one
export function readScopes(
  program: AstNode,
  locals: ReadonlySet<string>,
  given: readonly NamedScope[] = [],
): ScopeReads {
  const scopes: Scope[] = [];
  const keys: string[] = [];
  const named: NamedScope[] = [];
  const owned = new Set<AstNode>();
  const reads: ScopeReads = { scopes, keys, named, owns: (call) => owned.has(call) };
  // the second walk is paid only by the files that use a scope
  if (locals.size === 0 && given.length === 0) return reads;

  const bindings = new Map<string, Binding[]>();
  const bind = (name: string, within: AstNode, scope?: Scope, text?: string): void => {
    const held = bindings.get(name);
    if (held) held.push({ within, scope, text });
    else bindings.set(name, [{ within, scope, text }]);
  };
  const nearest = (name: string, at: AstNode): Binding | undefined => {
    let found: Binding | undefined;
    for (const binding of bindings.get(name) ?? []) {
      const { start, end } = binding.within;
      if (at.start < start || at.end > end) continue;
      if (!found || end - start <= found.within.end - found.within.start) found = binding;
    }
    return found;
  };

  for (const { name, prefix } of given) bind(name, program, { prefix });

  const holders: AstNode[] = [program];
  const within = (node: AstNode, only?: ReadonlySet<string>): AstNode => {
    for (let i = holders.length - 1; i > 0; i--) {
      const holder = holders[i]!;
      if (only && !only.has(holder.type)) continue;
      if (node.start >= holder.start && node.end <= holder.end) return holder;
    }
    return program;
  };

  const calls: { call: NodeOf<'CallExpression'>; name: AstNode }[] = [];
  const used: NodeOf<'Identifier'>[] = [];
  const exported = new Set<AstNode>();
  const declared: { name: string; scope: Scope }[] = [];
  const direct: { scope: Scope; key: string }[] = [];
  const prefixes: { scope: Scope; from: AstNode | undefined }[] = [];
  // identifiers that read no variable, and scoped(…) calls whose result was followed
  const settled = new Set<AstNode>();

  const scopeOf = (node: AstNode | null | undefined): Scope | undefined => {
    const call = scopedCall(node, locals);
    if (!call || settled.has(call)) return undefined;
    settled.add(call);
    const scope: Scope = {};
    scopes.push(scope);
    prefixes.push({ scope, from: call.arguments[1] });
    return scope;
  };
  const ask = (scope: Scope, key: string): void => {
    if (scope.prefix !== undefined) keys.push(`${scope.prefix}.${key}`);
    else (scope.asks ??= []).push(key);
  };

  walk(program, (node) => {
    if (FUNCTIONS.has(node.type) || BLOCKS.has(node.type)) holders.push(node);
    switch (node.type) {
      case 'ImportSpecifier':
      case 'ImportDefaultSpecifier':
      case 'ImportNamespaceSpecifier':
        bind(node.local.name, program);
        break;
      case 'VariableDeclaration':
        for (const declarator of node.declarations) {
          const holder = node.kind === 'var' ? within(node, FUNCTIONS) : within(node);
          const id = declarator.id;
          const scope = id.type === 'Identifier' ? scopeOf(declarator.init) : undefined;
          const text = node.kind === 'const' ? constText(declarator.init) : undefined;
          for (const name of patternNames(id)) {
            settled.add(name);
            bind(name.name, holder, scope, id.type === 'Identifier' ? text : undefined);
          }
          if (!scope || id.type !== 'Identifier') continue;
          if (exported.has(node)) scope.open = true;
          if (holder === program) declared.push({ name: id.name, scope });
        }
        break;
      case 'ExportNamedDeclaration':
        if (node.declaration) exported.add(node.declaration);
        break;
      case 'FunctionDeclaration':
      case 'ClassDeclaration':
        if (node.id) {
          settled.add(node.id);
          // the function is its own last holder, and its name is bound outside it
          bind(node.id.name, outside(node, holders, program));
        }
        break;
      case 'CatchClause':
        for (const name of patternNames(node.param)) bind(name.name, node);
        break;
      case 'MemberExpression':
      case 'OptionalMemberExpression':
        if (!node.computed) settled.add(node.property);
        break;
      case 'ObjectProperty':
        if (!node.computed && !node.shorthand) settled.add(node.key);
        break;
      case 'ObjectMethod':
      case 'ClassMethod':
      case 'ClassProperty':
        if (!node.computed) settled.add(node.key);
        break;
      case 'CallExpression': {
        const scope = scopeOf(node.callee);
        const key = staticString(node.arguments[0]);
        if (scope) {
          if (key === undefined) scope.open = true;
          else direct.push({ scope, key });
        } else if (node.callee.type === 'Identifier') {
          calls.push({ call: node, name: node.callee });
        }
        break;
      }
      case 'Identifier':
        used.push(node);
        break;
    }
    if (FUNCTIONS.has(node.type)) {
      for (const param of (node as NodeOf<'ArrowFunctionExpression'>).params) {
        for (const name of patternNames(param)) {
          settled.add(name);
          bind(name.name, node);
        }
      }
    }
    // a scoped(…) nobody follows was handed to something else
    if (node.type === 'CallExpression' && locals.has(identifierName(node.callee))) {
      const loose = scopeOf(node);
      if (loose) loose.open = true;
    }
  });

  // once every binding is known: a call may sit above the declaration it reads
  for (const { scope, from } of prefixes) {
    const name = identifierName(from);
    scope.prefix = staticString(from) ?? (name ? nearest(name, from!)?.text : undefined);
  }
  for (const { name, scope } of declared) named.push({ name, prefix: scope.prefix });
  for (const { scope, key } of direct) ask(scope, key);
  for (const { call, name } of calls) {
    const scope = nearest(identifierName(name), name)?.scope;
    if (!scope) continue;
    owned.add(call);
    const key = staticString(call.arguments[0]);
    if (key === undefined) continue;
    settled.add(name);
    ask(scope, key);
    // the markup of a component asks what its script declared
    if (scope.asks && !scopes.includes(scope)) scopes.push(scope);
  }
  for (const name of used) {
    if (settled.has(name)) continue;
    const scope = nearest(name.name, name)?.scope;
    if (!scope || scope.open) continue;
    scope.open = true;
    // the markup of a component opens what its script declared
    if (!scopes.includes(scope)) scopes.push(scope);
  }
  return reads;
}

// 'nav', or 'nav' as const
function constText(node: AstNode | null | undefined): string | undefined {
  return staticString(node?.type === 'TSAsExpression' ? node.expression : node);
}

function outside(node: AstNode, holders: readonly AstNode[], program: AstNode): AstNode {
  for (let i = holders.length - 1; i > 0; i--) {
    const holder = holders[i]!;
    if (holder !== node && node.start >= holder.start && node.end <= holder.end) return holder;
  }
  return program;
}

// every variable a pattern declares: { a, b: [c], ...d } = …
export function patternNames(node: AstNode | null | undefined): NodeOf<'Identifier'>[] {
  switch (node?.type) {
    case 'Identifier':
      return [node];
    case 'ObjectPattern':
      return node.properties.flatMap((property) =>
        patternNames(property.type === 'RestElement' ? property : (property.value as AstNode)),
      );
    case 'ArrayPattern':
      return node.elements.flatMap((element) => patternNames(element));
    case 'AssignmentPattern':
      return patternNames(node.left);
    case 'RestElement':
      return patternNames(node.argument as AstNode);
    case 'TSParameterProperty':
      return patternNames(node.parameter);
    default:
      return [];
  }
}
