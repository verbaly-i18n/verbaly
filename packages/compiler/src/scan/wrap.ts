import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import MagicString from 'magic-string';
import { glob } from 'tinyglobby';
import { cleanJsxText, isTReference } from './analyze';
import { lineOf, parseModule, walk, type AstNode, type NodeOf } from './ast';
import { bindT, type Bound, type Hook, type Where } from './bind';
import { editOf } from './edit';
import { reachAt, tScopes, type Reach, type TScope } from './reach';
import { includeWith, NOT_SOURCE, outsidePath, suggestedPattern } from './scope';
import type { ResolvedConfig } from '../config/config';
import { componentAdapters, readDependencies } from '../config/host';
import { withLineEndings } from '../util/eol';
import { counted } from '../util/text';
import { relativePath } from '../util/path';

export interface WrapEntry {
  file: string;
  line: number;
  text: string;
  kind: 'text' | 'attribute';
  attribute?: string;
}

export interface WrapSkip {
  file: string;
  line: number;
  text: string;
  reason: string;
}

// a file wrap could rewrite but will not, because the rewrite would not compile
export interface WrapBlocked {
  file: string;
  texts: number;
  client: boolean;
  // what to write or rename so t is in scope, for this project's framework and adapter
  binding: string;
}

// a file whose components had no t, and the line wrap writes in each so they do
export interface WrapBound extends Bound {
  file: string;
}

// a folder with texts to wrap that include leaves out, so this run never touched it
export interface WrapOutside {
  pattern: string;
  files: string[];
  texts: number;
}

export interface WrapResult {
  files: number;
  changed: string[];
  wrapped: WrapEntry[];
  skipped: WrapSkip[];
  bound: WrapBound[];
  blocked: WrapBlocked[];
  outside: WrapOutside[];
  // what include has to say to take those folders in; nothing where there are none
  include?: string;
}

export interface WrapOptions {
  write?: boolean;
}

// user-visible string attributes worth translating; everything else stays code
const WRAP_ATTRS = new Set(['title', 'alt', 'placeholder', 'aria-label']);

// their content is code or preformatted output, never interface copy
const CODE_TAGS = new Set(['code', 'pre', 'kbd', 'samp', 'var']);

const T_NAMES: ReadonlySet<string> = new Set(['t']);
const LETTER = /\p{L}/u;
const WHITESPACE = /\s/;

// JSX renders with React unless the project's library is Vue, and Svelte writes none
const JSX_ADAPTERS: ReadonlySet<string> = new Set(['@verbaly/react', '@verbaly/vue']);

function jsxAdapters(root: string): string[] {
  const named = componentAdapters(root).filter((adapter) => JSX_ADAPTERS.has(adapter));
  return named.length > 0 ? named : ['@verbaly/react'];
}

// only Next splits a component into server and client; elsewhere a component reads the hook
function bindingFor(cfg: ResolvedConfig, adapters: () => string[], client: boolean): string {
  if (cfg.host !== 'next')
    return `in the component: \`const t = useT()\` from ${adapters().join(' or ')}`;
  const onClient = '`const t = useT()` from @verbaly/next/client';
  if (client) return `"use client", so ${onClient}`;
  return `no "use client": a Server Component takes \`const t = await getT()\` from @verbaly/next/server, a client one ${onClient}`;
}

// files of the App Router no Client Component imports: what is in them renders on the server
const SERVER_ENTRY = /^(?:src\/)?app\/(?:.+\/)?(?:page|layout|template|default|not-found)\.[jt]sx$/;

// what a test or a story renders is an example, and no visitor reads it
const EXAMPLE = /(?:^|\/)__tests__\/|\.(?:test|spec|stories|story)\.[jt]sx$/;

// the hook a component of this file takes for sure; with nothing, a person says where t comes from
function hookIn(
  cfg: ResolvedConfig,
  adapters: () => string[],
  file: string,
  { client, async }: Where,
): Hook | undefined {
  if (EXAMPLE.test(file)) return undefined;
  const has = (path: string): boolean => existsSync(join(cfg.root, path));
  const declared = (from: string): boolean => Object.hasOwn(readDependencies(cfg.root), from);
  if (cfg.host === 'next') {
    // pages/ has no provider of ours
    if (!declared('@verbaly/next') || !(has('app') || has('src/app'))) return undefined;
    if (client) return { name: 'useT', from: '@verbaly/next/client' };
    // with no directive, a file is on the side of whoever imports it, and only these say which
    return async || SERVER_ENTRY.test(file)
      ? { name: 'getT', from: '@verbaly/next/server' }
      : undefined;
  }
  // on a server the hook needs a provider: an island of Astro, or an app of Vite with no page
  if (!cfg.host || cfg.host === 'astro' || (cfg.host === 'vite' && !has('index.html'))) {
    return undefined;
  }
  const only = adapters().length === 1 && adapters()[0] === '@verbaly/react';
  return only && declared('@verbaly/react') ? { name: 'useT', from: '@verbaly/react' } : undefined;
}

// a line to add is no help where t already names something else: that one has to be renamed
function adviceFor({ taken, bare }: Omit<Reach, 'bound'>, binding: () => string): string {
  if (!taken) return binding();
  const why = taken.from
    ? `it comes from ${taken.from}`
    : 'wrap does not know it as a translation function';
  return bare
    ? `${binding()}, once the t of line ${taken.line} has another name (${why})`
    : `give the t of line ${taken.line} another name (${why})`;
}

// its folder says it is no screen, where its name does not
const EXAMPLE_FOLDER = /(?:^|\/)(?:tests?|e2e|stories|cypress|playwright)\//;

// said and never written: whether a folder is part of the app is for its include to say
async function textsOutside(cfg: ResolvedConfig): Promise<WrapOutside[]> {
  if (cfg.include.length === 0) return [];
  const outside = outsidePath(cfg);
  const files = await glob(['**/*.{jsx,tsx}'], {
    cwd: cfg.root,
    ignore: [...NOT_SOURCE, ...cfg.exclude],
    absolute: true,
  });
  const found = new Map<string, WrapOutside>();
  for (const file of files.sort()) {
    const rel = outside(file);
    if (rel === undefined || EXAMPLE.test(rel) || EXAMPLE_FOLDER.test(rel)) continue;
    let code: string;
    try {
      code = readFileSync(file, 'utf8');
    } catch {
      continue; // gone or not ours to read, in a folder nobody asked about
    }
    const texts = wrapCode(code, rel).wrapped.length;
    if (texts === 0) continue;
    const pattern = suggestedPattern(rel);
    const entry = found.get(pattern) ?? { pattern, files: [], texts: 0 };
    entry.files.push(rel);
    entry.texts += texts;
    found.set(pattern, entry);
  }
  return [...found.values()];
}

// onboarding codemod: errs on skipping, never on inventing (ambiguous goes to the report)
export async function wrapProject(
  cfg: ResolvedConfig,
  options: WrapOptions = {},
): Promise<WrapResult> {
  const files = (
    await glob(cfg.include, { cwd: cfg.root, ignore: cfg.exclude, absolute: true })
  ).filter((file) => /\.[jt]sx$/.test(file));

  const result: WrapResult = {
    files: files.length,
    changed: [],
    wrapped: [],
    skipped: [],
    bound: [],
    blocked: [],
    outside: await textsOutside(cfg),
  };
  if (result.outside.length > 0) {
    result.include = includeWith(
      cfg,
      result.outside.map((entry) => entry.pattern),
    );
  }
  // read package.json once, and only when a file outside Next needs the hint
  let found: string[] | undefined;
  const adapters = (): string[] => (found ??= jsxAdapters(cfg.root));

  for (const file of files) {
    const code = readFileSync(file, 'utf8');
    const label = relativePath(cfg.root, file);
    const out = wrapCode(code, label, (where) => hookIn(cfg, adapters, label, where));
    result.wrapped.push(...out.wrapped);
    result.skipped.push(...out.skipped);
    if (out.code === undefined) continue;
    result.changed.push(label);
    // writing a t call into a file with no t is how wrap left 32 files uncompilable
    if (!out.hasT) {
      const binding = adviceFor(out, () => bindingFor(cfg, adapters, out.client));
      result.blocked.push({ file: label, texts: out.wrapped.length, client: out.client, binding });
      continue;
    }
    if (out.bound) result.bound.push({ file: label, ...out.bound });
    if (options.write) writeFileSync(file, withLineEndings(out.code, code));
  }
  return result;
}

export interface WrapCodeResult {
  code?: string;
  wrapped: WrapEntry[];
  skipped: WrapSkip[];
  hasT: boolean;
  // what brought t where it was missing
  bound?: Bound;
  // why the texts wait: a t that is something else, and whether verbaly's is missing as well
  taken?: TScope;
  bare: boolean;
  client: boolean;
}

export function wrapCode(
  code: string,
  file: string,
  hookOf?: (where: Where) => Hook | undefined,
): WrapCodeResult {
  const wrapped: WrapEntry[] = [];
  const skipped: WrapSkip[] = [];

  let parsed: NodeOf<'File'>;
  try {
    parsed = parseModule(code, true);
  } catch {
    // unparseable file: leave it alone
    return { wrapped, skipped, hasT: false, bare: true, client: false };
  }

  const ast = parsed.program;
  const scopes = tScopes(ast);
  const client = hasDirective(ast, 'use client');
  const s = new MagicString(code);
  const visited = new Set<AstNode>();
  let changed = false;
  // every text wrap writes needs a t that reaches it: one that does not keeps the file waiting
  const unreached: number[] = [];
  let taken: TScope | undefined;
  let bare = false;
  const write = (start: number, end: number, template: string): void => {
    s.overwrite(start, end, '{t`' + template + '`}');
    changed = true;
    const reach = reachAt(scopes, start);
    if (reach.bound) return;
    unreached.push(start);
    taken ??= reach.taken;
    bare ||= reach.bare;
  };

  walk(ast, (node) => {
    if (node.type !== 'JSXElement' && node.type !== 'JSXFragment') return;
    if (visited.has(node)) return;
    processElement(node);
  });

  // a t that is something else is a person's to rename, and a line of ours would not reach past it
  const edit = unreached.length > 0 && !taken && hookOf ? editOf(parsed, code, s) : undefined;
  const bound = edit && bindT(edit, unreached, hookOf!);
  const reached = unreached.length === 0 || Boolean(bound);
  const hasT = changed ? reached : scopes.some((scope) => scope.bound);
  const found = { wrapped, skipped, hasT, taken, bare, client, ...(bound && { bound }) };
  return changed ? { code: s.toString(), ...found } : found;

  function processElement(node: NodeOf<'JSXElement' | 'JSXFragment'>): void {
    visited.add(node);

    if (node.type === 'JSXElement') {
      const opening = node.openingElement;
      const name = opening.name;
      // <Trans> children and data-verbaly subtrees are already message-managed
      if (name.type === 'JSXIdentifier' && name.name === 'Trans') return markSubtree(node);
      if (hasVerbalyAttr(opening)) return markSubtree(node);
      if (name.type === 'JSXIdentifier' && CODE_TAGS.has(name.name)) {
        return markSubtree(node);
      }
      wrapAttributes(opening);
    }

    const children: AstNode[] = node.children ?? [];
    const hasElementChild = children.some(
      (c) => c.type === 'JSXElement' || c.type === 'JSXFragment',
    );
    const hasText = children.some(
      (c) =>
        (c.type === 'JSXText' && LETTER.test(c.value)) ||
        (c.type === 'JSXExpressionContainer' &&
          c.expression.type === 'StringLiteral' &&
          LETTER.test(c.expression.value)),
    );

    if (hasElementChild && hasText) {
      // splitting the sentence into fragments would ship broken translations
      skip(node, snippet(children), 'mixed text and markup: wrap by hand or use <Trans>');
      return markSubtree(node);
    }
    if (hasText) {
      wrapSegment(node, children);
      return markSubtree(node);
    }
    for (const child of children) {
      if (child.type === 'JSXElement' || child.type === 'JSXFragment') processElement(child);
    }
  }

  function wrapSegment(parent: AstNode, children: AstNode[]): void {
    const meaningful = children.filter(
      (c) =>
        (c.type === 'JSXText' && c.value.trim() !== '') ||
        (c.type === 'JSXExpressionContainer' && c.expression.type !== 'JSXEmptyExpression'),
    );
    if (meaningful.length === 0) return;

    const first = meaningful[0]!;
    const last = meaningful[meaningful.length - 1]!;

    // a message opening with an interpolation is a fragment: the translator never sees the sentence
    if (first.type === 'JSXExpressionContainer' && meaningful.length > 1) {
      skip(parent, snippet(children), 'starts with an interpolation: wrap the sentence by hand');
      return;
    }

    let template = '';
    let report = '';
    for (let i = children.indexOf(first); i <= children.indexOf(last); i++) {
      const child = children[i]!;
      if (child.type === 'JSXText') {
        let value = cleanJsxText(child.value);
        if (child === first) value = value.trimStart();
        if (child === last) value = value.trimEnd();
        template += escapeTemplate(value);
        report += value;
      } else if (child.type === 'JSXExpressionContainer') {
        const expr = child.expression;
        if (expr.type === 'JSXEmptyExpression') continue;
        if (usesT(expr)) {
          skip(parent, snippet(children), 'already uses t: finish it by hand');
          return;
        }
        if (containsJsx(expr)) {
          skip(
            parent,
            snippet(children),
            'an expression renders markup: wrap by hand or use <Trans>',
          );
          markSubtree(child);
          return;
        }
        if (expr.type === 'StringLiteral') {
          template += escapeTemplate(expr.value);
          report += expr.value;
        } else {
          const source = code.slice(expr.start, expr.end);
          template += '${' + source + '}';
          report += '${' + source + '}';
        }
      } else {
        return; // spread children and friends: bail quietly
      }
    }
    if (!LETTER.test(report)) return;
    if (isIdentifierLike(report)) return;

    const start = first.type === 'JSXText' ? first.start + leadingWs(first.value) : first.start;
    const end = last.type === 'JSXText' ? last.end - trailingWs(last.value) : last.end;

    write(start, end, template);
    wrapped.push({ file, line: lineOf(first), text: report, kind: 'text' });
  }

  function wrapAttributes(opening: NodeOf<'JSXOpeningElement'>): void {
    for (const attr of opening.attributes) {
      if (attr.type !== 'JSXAttribute') continue;
      const name = attr.name;
      if (name.type !== 'JSXIdentifier' || !WRAP_ATTRS.has(name.name)) continue;
      const value = attr.value;
      if (value?.type !== 'StringLiteral') continue;
      const raw = value.value;
      if (!LETTER.test(raw) || isIdentifierLike(raw)) continue;
      write(value.start, value.end, escapeTemplate(raw));
      wrapped.push({
        file,
        line: lineOf(value),
        text: raw,
        kind: 'attribute',
        attribute: name.name,
      });
    }
  }

  function skip(node: AstNode, text: string, reason: string): void {
    skipped.push({ file, line: lineOf(node), text, reason });
  }

  function snippet(children: AstNode[]): string {
    const start = children[0]?.start ?? 0;
    const end = children[children.length - 1]?.end ?? start;
    const text = code.slice(start, end).replace(/\s+/g, ' ').trim();
    return text.length > 60 ? text.slice(0, 59) + '…' : text;
  }

  function markSubtree(node: AstNode): void {
    walk(node, (n) => {
      if (n.type === 'JSXElement' || n.type === 'JSXFragment') visited.add(n);
    });
  }
}

// one lowercase token with no space is a slug, a handle or a value, not a sentence someone wrote
function isIdentifierLike(text: string): boolean {
  const trimmed = text.trim();
  if (WHITESPACE.test(trimmed)) return false;
  const first = [...trimmed].find((char) => LETTER.test(char));
  return first !== undefined && first !== first.toUpperCase();
}

// a directive is the only way a file states which side it renders on
function hasDirective(program: NodeOf<'Program'>, value: string): boolean {
  const directives = program.directives ?? [];
  return directives.some((d) => d.value?.value === value);
}

function hasVerbalyAttr(opening: NodeOf<'JSXOpeningElement'>): boolean {
  return opening.attributes.some((attr) => {
    if (attr.type !== 'JSXAttribute') return false;
    const name = attr.name;
    return name.type === 'JSXIdentifier' && name.name.startsWith('data-verbaly');
  });
}

// a t`…` / t(...) / t.id anywhere in the expression means a human already started here
function usesT(node: AstNode): boolean {
  let found = false;
  walk(node, (n) => {
    if (n.type === 'TaggedTemplateExpression' && isTReference(n.tag, T_NAMES)) {
      found = true;
    }
    if (n.type === 'CallExpression' && isTReference(n.callee, T_NAMES)) found = true;
  });
  return found;
}

function containsJsx(node: AstNode): boolean {
  let found = false;
  walk(node, (n) => {
    if (n.type === 'JSXElement' || n.type === 'JSXFragment') found = true;
  });
  return found;
}

// literal text run → template-literal-safe
function escapeTemplate(text: string): string {
  return text.replace(/[\\`]/g, '\\$&').replace(/\$\{/g, '\\${');
}

function leadingWs(text: string): number {
  return text.length - text.trimStart().length;
}

function trailingWs(text: string): number {
  return text.length - text.trimEnd().length;
}

export interface WrapReport {
  // "would wrap 2 texts in 1 file", with what waits for t said apart
  counts: string;
  // each text, what needs a human, and the files it would not write, without the next step
  lines: string[];
  // files the run wrote, or would write: the caller's next step depends on it
  files: number;
}

// the words of a wrap run, written once for the CLI and for verbaly_wrap
export function formatWrapResult(result: WrapResult, write: boolean): WrapReport {
  const blocked = new Set(result.blocked.map((entry) => entry.file));
  const done = result.changed.filter((file) => !blocked.has(file));
  const texts = result.wrapped.filter((entry) => !blocked.has(entry.file));
  let counts = `${write ? 'wrapped' : 'would wrap'} ${counted(texts.length, 'text')} in ${counted(done.length, 'file')}`;
  // a report that promised texts a write then refused read as a bug: the wait is said up front
  const waiting = result.wrapped.length - texts.length;
  if (!write && waiting > 0) {
    counts += `, and ${counted(waiting, 'text')} in ${counted(blocked.size, 'file')} once t is in scope`;
  }
  const lines: string[] = [];
  for (const entry of write ? texts : result.wrapped) {
    const attr = entry.kind === 'attribute' ? `${entry.attribute} → ` : '';
    lines.push(`  ${entry.file}:${entry.line}  ${attr}"${entry.text}"`);
  }
  if (result.bound.length > 0) {
    lines.push(`  ${write ? 'added' : 'and would add'} the line that brings t:`);
    for (const { file, line, from, components } of result.bound) {
      lines.push(`  ${file}  \`${line}\` from ${from}, in ${components.join(', ')}`);
    }
  }
  if (result.skipped.length > 0) {
    lines.push('  needs a human:');
    for (const entry of result.skipped) {
      lines.push(`  ${entry.file}:${entry.line}  "${entry.text}" (${entry.reason})`);
    }
  }
  if (result.blocked.length > 0) {
    lines.push(
      `  nothing written in ${counted(result.blocked.length, 'file')} with no t in scope:`,
    );
    for (const entry of result.blocked) {
      lines.push(`  ${entry.file}  ${counted(entry.texts, 'text')}, ${entry.binding}`);
    }
  }
  if (result.outside.length > 0) {
    lines.push('  not looked at, since include leaves them out:');
    for (const { files, texts } of result.outside) {
      const where = files[0]!.includes('/') ? `${files[0]!.split('/')[0]}/` : files[0]!;
      lines.push(`  ${where}  ${counted(texts, 'text')} in ${counted(files.length, 'file')}`);
    }
    lines.push(`    fix: set ${result.include} in your verbaly config, and run verbaly wrap again`);
  }
  return { counts, lines, files: done.length };
}
