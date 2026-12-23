import type * as babel from '@babel/types';
import { OTHER_I18N, VERBALY_SOURCE } from './analyze';
import {
  FUNCTIONS,
  identifierName,
  importedName,
  lineOf,
  walk,
  type AstNode,
  type NodeOf,
} from './ast';
import { BLOCKS, SCOPED, scopedCall } from './scopes';

// what a t is: a function that takes a text, something else, or the t another library owns
interface Owner {
  bound: boolean;
  // the library, or the function of the project, that hands out one that is not verbaly's
  from?: string;
}

// a stretch of the file where t means one thing
export interface TScope extends Owner {
  start: number;
  end: number;
  line: number;
}

// what a text meets where wrap would write it
export interface Reach {
  bound: boolean;
  // the t that is not verbaly's and covers the text
  taken?: TScope;
  // no t of verbaly around it either, so renaming that one is not enough
  bare: boolean;
}

const OURS: Owner = { bound: true };
const ELSE: Owner = { bound: false };

// a name that says it translates: t, translate; translations and translated are data
const TRANSLATES = /^[tT]$|(?:[Tt]ranslat(?:e|or)|[Ll]ocali[sz]e)(?![a-z])/;
// a function that hands out a t: useT, getOgT, createTranslator; translate('x') hands out a text
const HANDS_OUT =
  /^[a-z]\w*[a-z\d]T$|^(?:use|get|create|make)\w*(?:Translat(?:e|or)|Locali[sz]e)(?![a-z])/;
// the module of a default export, which has no name of its own
const MODULE = /([^/]+?)(?:\/index)?(?:\.[cm]?[jt]sx?)?$/;
// how other libraries hand out theirs, for a project that wraps one in a file of its own
const THEIR_FACTORY = /^(?:(?:use|get)Translations?|getFixedT)$/;
// react-i18next hands its t down as a prop, so in that file a t out of the props is theirs
const THEIR_PROPS = /^[wW]ithTranslation$/;

const CALLS = new Set(['CallExpression', 'NewExpression', 'OptionalCallExpression']);
// the types that name another type: any other shape says what a value is, and it is no function
const NAMING_TYPES = new Set(['TSTypeReference', 'TSTypeQuery', 'TSIndexedAccessType']);

// what a Set's answer cannot narrow to
type FunctionNode = NodeOf<babel.Function['type']>;
type CallNode = NodeOf<'CallExpression' | 'NewExpression' | 'OptionalCallExpression'>;

// every t of the file with the stretch it covers; a doubt is not bound, because wrap never guesses
export function tScopes(program: NodeOf<'Program'>): TScope[] {
  const scopes: TScope[] = [];
  const origins = new Origins(program);
  const mark = (within: AstNode, at: AstNode, owner: Owner | undefined): void => {
    if (!owner) return;
    scopes.push({ ...owner, start: within.start, end: within.end, line: lineOf(at) });
  };
  // block holds a const and fn a var, which are the same node at the top of a function
  const visit = (
    node: AstNode,
    block: AstNode,
    fn: AstNode,
    argument: boolean,
    kind = '',
  ): void => {
    let [inner, holder] = [block, fn];
    if (FUNCTIONS.has(node.type)) {
      inner = holder = node;
      if (node.type === 'FunctionDeclaration' && isT(node.id)) mark(block, node, OURS);
      for (const param of (node as FunctionNode).params) {
        mark(node, param, origins.ofParam(param, node as FunctionNode, argument));
      }
    } else if (BLOCKS.has(node.type)) {
      inner = node;
      if (node.type === 'CatchClause') mark(node, node, origins.ofPattern(node.param, ELSE));
    } else if (node.type === 'ImportDeclaration') {
      for (const spec of node.specifiers) mark(program, node, origins.ofImport(node, spec));
      return;
    } else if (node.type === 'ClassDeclaration') {
      if (isT(node.id)) mark(block, node, ELSE);
    } else if (node.type === 'VariableDeclarator') {
      mark(kind === 'var' ? fn : block, node, origins.ofVariable(node));
    }
    const args: AstNode[] | undefined = CALLS.has(node.type)
      ? (node as CallNode).arguments
      : undefined;
    const declared = node.type === 'VariableDeclaration' ? node.kind : '';
    for (const key in node) {
      if (key === 'loc' || key.endsWith('Comments') || key === 'extra') continue;
      const value = (node as unknown as Record<string, unknown>)[key];
      for (const child of Array.isArray(value) ? value : [value]) {
        if (isAstNode(child)) visit(child, inner, holder, args?.includes(child) ?? false, declared);
      }
    }
  };
  visit(program, program, program, false);
  return scopes;
}

// the innermost stretch that says anything about t decides
export function reachAt(scopes: readonly TScope[], position: number): Reach {
  const around = scopes.filter((scope) => position >= scope.start && position < scope.end);
  let nearest: TScope | undefined;
  for (const scope of around) {
    if (!nearest || scope.end - scope.start < nearest.end - nearest.start) nearest = scope;
  }
  const bound = nearest?.bound ?? false;
  return {
    bound,
    ...(nearest && !bound && { taken: nearest }),
    bare: !around.some((scope) => scope.bound),
  };
}

// reads what each t is from where it comes from
class Origins {
  private imports = new Map<string, { source: string; imported: string }>();
  private scoped = new Set<string>();
  private props?: Owner;

  constructor(program: NodeOf<'Program'>) {
    // imports are hoisted, so they are known before anything reads one
    for (const node of program.body) {
      if (node.type !== 'ImportDeclaration') continue;
      const source = node.source.value;
      for (const spec of node.specifiers) {
        const local = spec.local.name;
        const imported = spec.type === 'ImportSpecifier' ? importedName(spec.imported) : local;
        this.imports.set(local, { source, imported });
        if (imported === SCOPED && VERBALY_SOURCE.test(source)) this.scoped.add(local);
        if (THEIR_PROPS.test(imported) && OTHER_I18N.test(source)) {
          this.props = { bound: false, from: source };
        }
      }
    }
  }

  ofImport(
    node: NodeOf<'ImportDeclaration'>,
    spec: NodeOf<'ImportDeclaration'>['specifiers'][number],
  ): Owner | undefined {
    if (!isT(spec.local) || node.importKind === 'type') return undefined;
    if (spec.type === 'ImportSpecifier' && spec.importKind === 'type') return undefined;
    const source = node.source.value;
    if (OTHER_I18N.test(source)) return { bound: false, from: source };
    if (spec.type === 'ImportNamespaceSpecifier') return ELSE;
    if (spec.type === 'ImportSpecifier') return says(importedName(spec.imported));
    const name = MODULE.exec(source)?.[1] ?? '';
    return name === 'i18n' ? OURS : says(name);
  }

  ofParam(param: AstNode, fn: FunctionNode, argument: boolean): Owner | undefined {
    const target = param.type === 'AssignmentPattern' ? param.left : param;
    const type = annotationOf(target);
    if (!isT(target)) {
      const owner = this.ofPattern(target);
      if (!owner?.bound) return owner;
      const member = memberT(type);
      return member ? this.ofType(member, fn) : (this.props ?? owner);
    }
    // tabs.map((t) => …): that t is a tab
    if (argument) return ELSE;
    if (type && type.type !== 'TSAnyKeyword') return this.ofType(type, fn);
    return param.type === 'AssignmentPattern' ? this.ofValue(param.right) : OURS;
  }

  ofVariable(node: NodeOf<'VariableDeclarator'>): Owner | undefined {
    const { id, init } = node;
    if (!isT(id)) return this.ofPattern(id, this.theirs(rootOf(init)) ?? this.fromProps(init));
    // a scope of one group takes keys and no texts
    if (scopedCall(init, this.scoped)) return ELSE;
    const owner = this.ofValue(init);
    const type = annotationOf(id);
    return owner.bound || owner.from || !type ? owner : this.ofType(type);
  }

  // the t a pattern declares, by the key it comes out of; given is what all of the pattern is
  ofPattern(pattern: AstNode | null | undefined, given?: Owner, key = ''): Owner | undefined {
    switch (pattern?.type) {
      case 'Identifier':
        return isT(pattern) ? (given ?? says(key)) : undefined;
      case 'AssignmentPattern':
        return this.ofPattern(pattern.left, given, key);
      case 'RestElement':
        return this.ofPattern(pattern.argument, given);
      case 'ArrayPattern':
        return first(pattern.elements, (element) => this.ofPattern(element, given));
      case 'ObjectPattern':
        return first(pattern.properties, (property) =>
          property.type === 'RestElement'
            ? this.ofPattern(property, given)
            : this.ofPattern(property.value, given, property.computed ? '' : keyOf(property.key)),
        );
      default:
        return undefined;
    }
  }

  private ofValue(node: AstNode | null | undefined): Owner {
    switch (node?.type) {
      case 'AwaitExpression':
        return this.ofValue(node.argument);
      case 'TSAsExpression':
      case 'TSSatisfiesExpression':
      case 'TSNonNullExpression':
        return this.ofValue(node.expression);
      case 'LogicalExpression':
        return either(this.ofValue(node.left), this.ofValue(node.right));
      case 'ConditionalExpression':
        return either(this.ofValue(node.consequent), this.ofValue(node.alternate));
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        return OURS;
      case 'Identifier':
        return this.ofName(node.name);
      case 'MemberExpression':
      case 'OptionalMemberExpression':
        if (node.computed) return ELSE;
        return this.theirs(rootOf(node)) ?? this.fromProps(node) ?? says(keyOf(node.property));
      case 'CallExpression':
      case 'OptionalCallExpression': {
        const callee = node.callee.type === 'MemberExpression' ? node.callee.property : node.callee;
        const theirs = this.theirs(rootOf(node)) ?? this.theirs(callee);
        if (theirs) return theirs;
        if (HANDS_OUT.test(this.nameOf(identifierName(callee)))) return OURS;
        // use(getT()) and useMemo(() => v.t, [v]) hand back what they were given
        return first(node.arguments, (argument) => this.kept(argument)) ?? ELSE;
      }
      default:
        return ELSE;
    }
  }

  private kept(argument: AstNode): Owner | undefined {
    const arrow = argument.type === 'ArrowFunctionExpression' && argument.params.length === 0;
    const value = arrow ? argument.body : argument;
    if (!arrow && value.type !== 'CallExpression') return undefined;
    const owner = this.ofValue(value);
    return owner.bound || owner.from ? owner : undefined;
  }

  private ofName(name: string): Owner {
    return this.theirs(name) ?? says(this.nameOf(name));
  }

  // the name its author gave it, whatever the file calls it
  private nameOf(name: string): string {
    return this.imports.get(name)?.imported ?? name;
  }

  private fromProps(node: AstNode | null | undefined): Owner | undefined {
    const root = rootOf(node);
    return root?.type === 'ThisExpression' || identifierName(root) === 'props'
      ? this.props
      : undefined;
  }

  private theirs(at: AstNode | string | undefined): Owner | undefined {
    const name = typeof at === 'string' ? at : identifierName(at);
    const source = this.imports.get(name)?.source ?? '';
    if (OTHER_I18N.test(source)) return { bound: false, from: source };
    return THEIR_FACTORY.test(name) ? { bound: false, from: name } : undefined;
  }

  private ofType(type: AstNode, fn?: FunctionNode): Owner {
    if (type.type === 'TSFunctionType') return OURS;
    if (type.type === 'TSUnionType') {
      return first(type.types, (one) => found(this.ofType(one, fn))) ?? ELSE;
    }
    if (!NAMING_TYPES.has(type.type)) return ELSE;
    const generics = new Set(genericsOf(fn));
    let owner = ELSE;
    walk(type, (node) => {
      if (owner !== ELSE) return;
      // Verbaly['t']
      if (node.type === 'StringLiteral' && node.value === 't') owner = OURS;
      const name = identifierName(node);
      if (!name || generics.has(name)) return;
      const named = this.nameOf(name);
      if (named === 'TFunction' || HANDS_OUT.test(named)) owner = this.theirs(name) ?? OURS;
      else owner = found(this.ofName(name)) ?? ELSE;
    });
    return owner;
  }
}

function says(name: string): Owner {
  return TRANSLATES.test(name) ? OURS : ELSE;
}

function found(owner: Owner): Owner | undefined {
  return owner.bound || owner.from ? owner : undefined;
}

function either(one: Owner, other: Owner): Owner {
  return found(one) ?? other;
}

function first<T>(items: readonly T[], read: (item: T) => Owner | undefined): Owner | undefined {
  for (const item of items) {
    const owner = read(item);
    if (owner) return owner;
  }
  return undefined;
}

function isT(node: AstNode | null | undefined): boolean {
  return identifierName(node) === 't';
}

function keyOf(node: AstNode): string {
  return node.type === 'StringLiteral' ? node.value : identifierName(node);
}

// i18next in i18next.t, and useVerbaly in useVerbaly()!.t
function rootOf(node: AstNode | null | undefined): AstNode | undefined {
  switch (node?.type) {
    case 'MemberExpression':
    case 'OptionalMemberExpression':
      return rootOf(node.object);
    case 'CallExpression':
    case 'OptionalCallExpression':
      return rootOf(node.callee);
    case 'AwaitExpression':
      return rootOf(node.argument);
    case 'TSAsExpression':
    case 'TSNonNullExpression':
      return rootOf(node.expression);
    default:
      return node ?? undefined;
  }
}

function annotationOf(node: AstNode): AstNode | undefined {
  if (node.type !== 'Identifier' && node.type !== 'ObjectPattern') return undefined;
  const type = node.typeAnnotation;
  return type?.type === 'TSTypeAnnotation' ? type.typeAnnotation : undefined;
}

// ({ t }: { t: Task }): the type of the prop, when it is written there
function memberT(type: AstNode | undefined): AstNode | undefined {
  if (type?.type !== 'TSTypeLiteral') return undefined;
  for (const member of type.members) {
    if (member.type === 'TSPropertySignature' && isT(member.key)) {
      return member.typeAnnotation?.typeAnnotation;
    }
  }
  return undefined;
}

function genericsOf(fn: FunctionNode | undefined): string[] {
  const declared = fn?.typeParameters;
  if (declared?.type !== 'TSTypeParameterDeclaration') return [];
  return declared.params.map((param) => identifierName(param.name));
}

function isAstNode(value: unknown): value is AstNode {
  return typeof (value as { type?: unknown } | null)?.type === 'string';
}
