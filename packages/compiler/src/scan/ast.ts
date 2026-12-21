import { parse, type ParserPlugin } from '@babel/parser';
import type * as babel from '@babel/types';

// the parser sets start and end on every node: babel's types leave them optional for built ones
export type Parsed<T> = T extends babel.Node
  ? { [K in keyof T]: Parsed<T[K]> } & { start: number; end: number }
  : T extends readonly (infer U)[]
    ? Parsed<U>[]
    : T;

export type AstNode = Parsed<babel.Node>;

// the node of one type, which is what a check of node.type leaves
export type NodeOf<T extends AstNode['type']> = Extract<AstNode, { type: T }>;

// what a source file may hold beyond TypeScript, whatever library or proposal it comes from
const SYNTAX: ParserPlugin[] = [
  'typescript',
  'decoratorAutoAccessors',
  'deferredImportEvaluation',
  'sourcePhaseImports',
];

// the one way a script is read; it throws what babel says of a file it cannot read
export function parseModule(code: string, jsx: boolean): NodeOf<'File'> {
  const read = (decorators: ParserPlugin): NodeOf<'File'> =>
    parse(code, {
      sourceType: 'module',
      errorRecovery: true,
      plugins: [...SYNTAX, decorators, ...(jsx ? (['jsx'] as const) : [])],
    }) as NodeOf<'File'>;
  try {
    // the decorators Angular, Nest, Lit and MobX write, on a parameter too
    return read('decorators-legacy');
  } catch (error) {
    // export @dec class exists only in the newer ones, which have no decorator on a parameter
    if (!code.includes('@')) throw error;
    try {
      return read('decorators');
    } catch {
      throw error;
    }
  }
}

const SKIP_KEYS = new Set(['loc', 'leadingComments', 'trailingComments', 'innerComments', 'extra']);

export function lineOf(node: AstNode): number {
  const loc = node.loc;
  return loc?.start?.line ?? 1;
}

export const FUNCTIONS = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
  'ObjectMethod',
  'ClassMethod',
  'ClassPrivateMethod',
]);

export function importedName(node: AstNode): string {
  return node.type === 'StringLiteral' ? node.value : identifierName(node);
}

export function identifierName(node: AstNode | null | undefined): string {
  return node?.type === 'Identifier' ? node.name : '';
}

// a key is a literal however it is spelled: '…', `…` with no ${}, or {'…'} in a JSX attribute
export function staticString(node: AstNode | null | undefined): string | undefined {
  if (!node) return undefined;
  if (node.type === 'StringLiteral') return node.value;
  if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
    return cookedValue(node.quasis[0]);
  }
  if (node.type === 'JSXExpressionContainer') return staticString(node.expression);
  return undefined;
}

export function cookedValue(element: NodeOf<'TemplateElement'> | undefined): string {
  if (!element) return '';
  const value = element.value;
  return value.cooked ?? value.raw;
}

export function walk(node: AstNode, visit: (node: AstNode) => void): void {
  visit(node);
  for (const key in node) {
    if (SKIP_KEYS.has(key)) continue;
    const value = (node as unknown as Record<string, unknown>)[key];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (isNode(item)) walk(item, visit);
      }
    } else if (isNode(value)) {
      walk(value, visit);
    }
  }
}

function isNode(value: unknown): value is AstNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { type?: unknown }).type === 'string'
  );
}
