import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import MagicString from 'magic-string';
import { glob } from 'tinyglobby';
import { buildTransMessage, cleanJsxText, isTReference, VERBALY_SOURCE } from './analyze';
import { identifierName, lineOf, parseModule, walk, type AstNode, type NodeOf } from './ast';
import {
  bindT,
  importAll,
  transFrom,
  type Bound,
  type Hook,
  type HooksOf,
  type Where,
} from './bind';
import { editOf, names, unwrapped } from './edit';
import { reachAt, tScopes, type Reach, type TScope } from './reach';
import { includeWith, outsideFiles, outsidePath, suggestedPattern } from './scope';
import type { ResolvedConfig } from '../config/config';
import { componentAdapters, readDependencies } from '../config/host';
import { withLineEndings } from '../util/eol';
import { counted } from '../util/text';
import { relativePath } from '../util/path';

export interface WrapEntry {
  file: string;
  line: number;
  text: string;
  // rich: a sentence with marked words, which goes in a <Trans> and not in a t
  kind: 'text' | 'attribute' | 'rich';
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

// one hook everywhere; only in Next can a component wait, and there it takes the other one
function bindingFor(cfg: ResolvedConfig, adapters: () => string[], client: boolean): string {
  if (cfg.host !== 'next')
    return `in the component: \`const t = useT()\` from ${adapters().join(' or ')}`;
  const hook = 'in the component: `const t = useT()` from @verbaly/next/client';
  if (client) return hook;
  return `${hook}, or \`const t = await getT()\` from @verbaly/next/server in an async one`;
}

function bindingApart(cfg: ResolvedConfig): string {
  const t = cfg.host === 'next' ? '`await getT({ locale })` from @verbaly/next/server' : 'a t';
  return `it is drawn apart from the page, as an email or an image is: hand it ${t}, in the language of its reader`;
}

const ON_BOTH_SIDES: Hook = { name: 'useT', from: '@verbaly/next/client' };
const ON_THE_SERVER: Hook = { name: 'getT', from: '@verbaly/next/server' };

// files of the App Router no Client Component imports: what is in them renders on the server
const SERVER_ENTRY = /^(?:src\/)?app\/(?:.+\/)?(?:page|layout|template|default|not-found)\.[jt]sx$/;

// what a test or a story renders is an example, and no visitor reads it
const EXAMPLE = /(?:^|\/)__tests__\/|\.(?:test|spec|stories|story)\.[jt]sx$/;

// an image, an email or a pdf: drawn apart from any page, in the language of whoever gets it
const APART_FILE =
  /^(?:src\/)?app\/(?:.+\/)?(?:(?:(?:apple-)?icon|(?:opengraph|twitter)-image)\d*|route)\.[jt]sx$|(?:^|\/)emails?\//;
const APART_MODULE =
  /from\s*['"](?:next\/og|@vercel\/og|satori|react-email|@react-email\/[^'"]+|@react-pdf\/renderer)['"]/;

function hasOldPages(root: string): boolean {
  return ['pages', 'src/pages'].some((dir) => {
    try {
      const files = readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' });
      return files.some((file) => /\.[jt]sx?$/.test(file) && !/^api[\\/]/.test(file));
    } catch {
      return false;
    }
  });
}

// the hooks a component of this file takes for sure; with none, a person says where t comes from
function hooksIn(
  cfg: ResolvedConfig,
  adapters: () => string[],
  file: string,
  { client, async }: Where,
  coming: readonly string[],
): Hook[] {
  const has = (path: string): boolean => existsSync(join(cfg.root, path));
  const declared = (from: string): boolean =>
    coming.includes(from) || Object.hasOwn(readDependencies(cfg.root), from);
  if (cfg.host === 'next') {
    if (!declared('@verbaly/next') || !(has('app') || has('src/app'))) return [];
    if (client) return [ON_BOTH_SIDES];
    if (async) return [ON_THE_SERVER];
    // a page of pages/ has no provider of ours, and any component may be in one
    if (hasOldPages(cfg.root)) return [];
    // a text only the server says does not travel, so a page that can wait does
    return SERVER_ENTRY.test(file) ? [ON_THE_SERVER, ON_BOTH_SIDES] : [ON_BOTH_SIDES];
  }
  // on a server the hook needs a provider: an island of Astro, or an app of Vite with no page
  if (!cfg.host || cfg.host === 'astro' || (cfg.host === 'vite' && !has('index.html'))) return [];
  const only = adapters().length === 1 && adapters()[0] === '@verbaly/react';
  return only && declared('@verbaly/react') ? [{ name: 'useT', from: '@verbaly/react' }] : [];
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
  const outside = outsidePath(cfg);
  const files = (await outsideFiles(cfg)).filter((file) => /\.[jt]sx$/.test(file));
  const found = new Map<string, WrapOutside>();
  for (const file of files) {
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
  return wrapFiles(cfg, options, []);
}

// how many texts wrap finds, and how many it would write, once the packages on their way are in
export async function plainTexts(
  cfg: ResolvedConfig,
  coming: readonly string[],
): Promise<{ all: number; ready: number }> {
  const { wrapped, blocked } = await wrapFiles(cfg, {}, coming);
  const waiting = blocked.reduce((count, entry) => count + entry.texts, 0);
  return { all: wrapped.length, ready: wrapped.length - waiting };
}

async function wrapFiles(
  cfg: ResolvedConfig,
  options: WrapOptions,
  coming: readonly string[],
): Promise<WrapResult> {
  const files = (
    await glob(cfg.include, { cwd: cfg.root, ignore: cfg.exclude, absolute: true })
  ).filter((file) => /\.[jt]sx$/.test(file) && !EXAMPLE.test(relativePath(cfg.root, file)));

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
    const apart = APART_FILE.test(label) || APART_MODULE.test(code);
    const out = wrapCode(code, label, (where) =>
      apart ? [] : hooksIn(cfg, adapters, label, where, coming),
    );
    result.wrapped.push(...out.wrapped);
    result.skipped.push(...out.skipped);
    if (out.code === undefined) continue;
    result.changed.push(label);
    // writing a t call into a file with no t is how wrap left 32 files uncompilable
    if (!out.hasT) {
      const binding = adviceFor(out, () =>
        apart ? bindingApart(cfg) : bindingFor(cfg, adapters, out.client),
      );
      result.blocked.push({ file: label, texts: out.wrapped.length, client: out.client, binding });
      continue;
    }
    for (const bound of out.bound ?? []) result.bound.push({ file: label, ...bound });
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
  bound?: Bound[];
  // why the texts wait: a t that is something else, and whether verbaly's is missing as well
  taken?: TScope;
  bare: boolean;
  client: boolean;
}

export function wrapCode(code: string, file: string, hooksOf?: HooksOf): WrapCodeResult {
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
  const icons = iconNames(ast);
  const drawn = drawnNames(ast, code);
  const client = hasDirective(ast, 'use client');
  const s = new MagicString(code);
  const edit = hooksOf && editOf(parsed, code, s);
  const ownTrans = importsTrans(ast);
  const canTrans = edit && (ownTrans || !names(edit, 'Trans'));
  const trans: string[] = [];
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
  const brought =
    edit && unreached.length > 0 && !taken ? bindT(edit, unreached, hooksOf!) : undefined;
  const bound = brought?.bound;
  const reached = unreached.length === 0 || Boolean(brought);
  if (edit && reached) {
    // one name for both sides of a file is the one that works on both
    const from = new Set(trans).size > 1 ? ON_BOTH_SIDES.from : trans[0];
    const hooks = brought?.hooks ?? [];
    importAll(edit, [...hooks, ...(from && !ownTrans ? [{ name: 'Trans', from }] : [])]);
  }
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
      if (isFontIcon(opening)) return markSubtree(node);
      wrapAttributes(opening);
    }

    const all: AstNode[] = node.children ?? [];
    const children = withoutIcons(all, icons);
    for (const child of all) {
      if (children.includes(child)) continue;
      walk(child, (inner) => {
        if (!visited.has(inner) && inner.type === 'JSXElement') processElement(inner);
      });
    }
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
      if (writeTrans(children)) return markSubtree(node);
      // splitting the sentence into fragments would ship broken translations
      skip(node, snippet(children), 'mixed text and markup: wrap by hand or use <Trans>');
      // its marked words wait with it, and a part of the screen in it is read on its own
      return children.forEach(markWords);
    }
    if (hasText) {
      wrapSegment(node, children);
      return markSubtree(node);
    }
    for (const child of children) {
      if (child.type === 'JSXElement' || child.type === 'JSXFragment') processElement(child);
    }
  }

  // the whole sentence, as the message extract will read in it
  function writeTrans(children: AstNode[]): boolean {
    if (!canTrans || !children.every(isOfSentence)) return false;
    const sides = trimmed(children, isBlank);
    const [first, last] = [sides[0]!, sides.at(-1)!];
    // one that opens with a value is a fragment here as well: what comes before it is not seen
    if (first.type === 'JSXExpressionContainer' && first.expression.type !== 'StringLiteral') {
      return false;
    }
    const built = buildTransMessage(code, children, T_NAMES);
    if (typeof built === 'string') return false;
    const from = transFrom(edit!, first.start, hooksOf!);
    if (!from) return false;
    const start = first.type === 'JSXText' ? first.start + leadingWs(first.value) : first.start;
    const end = last.type === 'JSXText' ? last.end - trailingWs(last.value) : last.end;
    s.appendRight(start, '<Trans>');
    s.appendLeft(end, '</Trans>');
    changed = true;
    trans.push(from);
    wrapped.push({ file, line: lineAt(start), text: built.text.trim(), kind: 'rich' });
    return true;
  }

  // what keeps a value out of a message, in the words of the report
  function whyNot(expr: AstNode): string | undefined {
    if (usesT(expr)) return 'already uses t: finish it by hand';
    if (containsJsx(expr)) return 'an expression renders markup: wrap by hand or use <Trans>';
    if (outcomes(expr).some((value) => isDrawn(value, drawn))) {
      return 'a value may be an element, which a message would show as text: wrap by hand';
    }
    if (outcomes(expr).some(saysWords)) {
      return 'picks its words in the code: write them in the text, as a plural or a select';
    }
    return undefined;
  }

  function lineAt(place: number): number {
    return code.slice(0, place).split('\n').length;
  }

  function isOfSentence(node: AstNode): boolean {
    if (node.type === 'JSXText') return true;
    if (node.type === 'JSXFragment') return node.children.every(isOfSentence);
    if (node.type === 'JSXExpressionContainer') {
      const { expression } = node;
      if (expression.type === 'StringLiteral') return true;
      return whyNot(expression) === undefined;
    }
    if (node.type !== 'JSXElement' || hasWords(node.openingElement)) return false;
    if (drawsNoText(node, icons)) return node.children.every(isBlank);
    return MARKS_WORDS.test(tagName(node.openingElement.name)) && node.children.every(isOfSentence);
  }

  function hasWords(opening: NodeOf<'JSXOpeningElement'>): boolean {
    return opening.attributes.some(
      (attr) =>
        attr.type === 'JSXAttribute' &&
        attr.name.type === 'JSXIdentifier' &&
        WRAP_ATTRS.has(attr.name.name) &&
        attr.value?.type === 'StringLiteral' &&
        LETTER.test(attr.value.value),
    );
  }

  // what belongs to the sentence waits with it, wherever an expression of it holds it
  function markWords(child: AstNode): void {
    let after = child.start;
    walk(child, (node) => {
      if (node.start < after) return;
      const words = (child: AstNode): boolean =>
        child.type === 'JSXText' && LETTER.test(child.value);
      const isSentence = node.type === 'JSXFragment' && node.children.some(words);
      if (node.type !== 'JSXElement' && !isSentence) return;
      after = node.end;
      if (isSentence || (node.type === 'JSXElement' && !isPartOfScreen(node))) markSubtree(node);
    });
  }

  function wrapSegment(parent: AstNode, children: AstNode[]): void {
    // a space written as {' '} at an end parts the text from what is next to it
    const meaningful = trimmed(
      children,
      (c) =>
        isBlank(c) ||
        (c.type === 'JSXExpressionContainer' && c.expression.type === 'JSXEmptyExpression'),
    ).filter((c) => !isBlank(c));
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
        const why = expr.type === 'StringLiteral' ? undefined : whyNot(expr);
        if (why) {
          skip(parent, snippet(children), why);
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

function importsTrans(program: NodeOf<'Program'>): boolean {
  return program.body.some(
    (node) =>
      node.type === 'ImportDeclaration' &&
      VERBALY_SOURCE.test(node.source.value) &&
      node.specifiers.some((spec) => spec.local.name === 'Trans'),
  );
}

// the tags that say something about the words in them, and the links: no other part of a screen
const MARKS_WORDS =
  /^(?:a|abbr|b|bdi|bdo|cite|code|data|del|dfn|em|i|ins|kbd|mark|q|s|samp|small|span|strong|sub|sup|time|u|var)$|(?:Link|Anchor)$|^(?:Strong|Em|Bold|Italic|Code|Kbd|Mark|Highlight)$/;

// a block of the browser, or a component with elements in it: <Key>Enter</Key> may be a word
function isPartOfScreen(node: NodeOf<'JSXElement'>): boolean {
  const name = tagName(node.openingElement.name);
  if (MARKS_WORDS.test(name)) return false;
  return /^[a-z]/.test(name) || node.children.some((child) => child.type === 'JSXElement');
}

// what hands out icons, by the name of its module or of the icon itself
const ICON_MODULE =
  /icons(?![a-z])|(?<![a-z])icon(?![a-z])|iconoir|iconify|lucide|feather|phosphor/i;
const ICON_NAME = /Icon$|^Icons?\./;
// a component with no children that draws a field or a figure, never a value: <Price /> is not one
const FIGURE =
  /(?:Avatar|Checkbox|Divider|Dot|Flag|Image|Indicator|Input|Loader|Loading|Logo|Progress|Radio|Radio(?:Group)?Item|Separator|Skeleton|Spinner|Swatch|Switch|Toggle)$/;

function iconNames(program: NodeOf<'Program'>): ReadonlySet<string> {
  const names = new Set<string>();
  for (const node of program.body) {
    if (node.type !== 'ImportDeclaration' || !ICON_MODULE.test(node.source.value)) continue;
    for (const { local } of node.specifiers) names.add(local.name);
  }
  return names;
}

// white space between two elements, or the {' '} that stands for it
function isBlank(node: AstNode): boolean {
  if (node.type === 'JSXText') return node.value.trim() === '';
  return (
    node.type === 'JSXExpressionContainer' &&
    node.expression.type === 'StringLiteral' &&
    node.expression.value.trim() === ''
  );
}

function trimmed(nodes: AstNode[], off: (node: AstNode) => boolean): AstNode[] {
  let [start, end] = [0, nodes.length];
  while (start < end && off(nodes[start]!)) start++;
  while (end > start && off(nodes[end - 1]!)) end--;
  return nodes.slice(start, end);
}

// the children between the icons of both ends, or all of them where one is part of the sentence
function withoutIcons(children: AstNode[], icons: ReadonlySet<string>): AstNode[] {
  const isIcon = (node: AstNode): boolean => isBlank(node) || drawsNoText(node, icons);
  const rest = trimmed(children, isIcon);
  // what starts with a capital starts there: <Checkbox /> Remember me
  const lead = rest[0];
  if (
    lead?.type === 'JSXElement' &&
    lead.children.every(isBlank) &&
    FIGURE.test(tagName(lead.openingElement.name))
  ) {
    const after = trimmed(rest.slice(1), isBlank);
    if (after[0]?.type === 'JSXText' && /^\P{L}*\p{Lu}/u.test(after[0].value)) return after;
  }
  return rest;
}

// <i class="material-icons">home</i> draws a house, and its word is the name of the drawing
function isFontIcon(opening: NodeOf<'JSXOpeningElement'>): boolean {
  return opening.attributes.some(
    (attr) =>
      attr.type === 'JSXAttribute' &&
      attr.name.name === 'className' &&
      attr.value?.type === 'StringLiteral' &&
      /\bmaterial-(?:icons|symbols)/.test(attr.value.value),
  );
}

// an icon, a field or a break: what it draws is no part of the words next to it
function drawsNoText(node: AstNode, icons: ReadonlySet<string>): boolean {
  const same = (inner: AstNode): boolean => drawsNoText(inner, icons);
  if (node.type === 'NullLiteral') return true;
  if (node.type === 'JSXExpressionContainer') return same(node.expression);
  if (node.type === 'LogicalExpression') return node.operator === '&&' && same(node.right);
  if (node.type === 'ConditionalExpression') return same(node.consequent) && same(node.alternate);
  if (node.type !== 'JSXElement') return false;
  const name = tagName(node.openingElement.name);
  if (name === 'svg' || isFontIcon(node.openingElement)) return true;
  const inside = node.children.filter((child) => !isBlank(child));
  if (inside.length > 0) return inside.every(same);
  if (ICON_NAME.test(name) || icons.has(name.split('.')[0]!)) return true;
  const raw = node.openingElement.attributes.some(
    (attr) => attr.type !== 'JSXAttribute' || attr.name.name === 'dangerouslySetInnerHTML',
  );
  return /^[a-z]/.test(name) && !raw;
}

function tagName(name: NodeOf<'JSXOpeningElement'>['name']): string {
  if (name.type === 'JSXMemberExpression') return `${tagName(name.object)}.${name.property.name}`;
  return name.type === 'JSXIdentifier' ? name.name : '';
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

// what an expression may come to: every branch of a choice, and never the arguments of a call
function outcomes(node: AstNode): AstNode[] {
  const value = unwrapped(node)!;
  if (value.type === 'ConditionalExpression') {
    return [...outcomes(value.consequent), ...outcomes(value.alternate)];
  }
  if (value.type === 'LogicalExpression') {
    const left = value.operator === '&&' ? [] : outcomes(value.left);
    return [...left, ...outcomes(value.right)];
  }
  // (many ? 'tasks' : 'task').toUpperCase()
  if (value.type === 'CallExpression' && value.callee.type === 'MemberExpression') {
    return [value, ...outcomes(value.callee.object)];
  }
  return [value];
}

// 'task' as a value would show that word as it is in every language
function saysWords(node: AstNode): boolean {
  if (node.type === 'StringLiteral') return LETTER.test(node.value);
  if (node.type === 'BinaryExpression') {
    return node.operator === '+' && [node.left, node.right].some(saysWords);
  }
  return node.type === 'TemplateLiteral' && node.quasis.some((q) => LETTER.test(q.value.raw));
}

// the names of this file that hold an element: a prop typed as one, or a constant that is one
function drawnNames(program: NodeOf<'Program'>, code: string): ReadonlySet<string> {
  const names = new Set(['children']);
  walk(program, (node) => {
    if (node.type === 'TSPropertySignature' && node.typeAnnotation) {
      const type = code.slice(node.typeAnnotation.start, node.typeAnnotation.end);
      if (/\b(?:React(?:Node|Element|Child)|JSX\.Element)\b/.test(type)) {
        names.add(identifierName(node.key));
      }
    }
    if (node.type !== 'VariableDeclarator' || !node.init) return;
    const isElement = (value: AstNode): boolean =>
      value.type === 'JSXElement' || value.type === 'JSXFragment';
    if (outcomes(node.init).some(isElement)) names.add(identifierName(node.id));
  });
  return names;
}

// {children}, {icon} or {renderHint()}: a message shows an element as [object Object]
function isDrawn(node: AstNode, drawn: ReadonlySet<string>): boolean {
  const of = node.type === 'CallExpression' ? node.callee : node;
  const name = identifierName(of.type === 'MemberExpression' ? of.property : of);
  return drawn.has(name) || /^icon$|Icon$|^render(?=[A-Z]|$)/.test(name);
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
    const at = entry.kind === 'attribute' ? `${entry.attribute} → ` : '';
    const how = entry.kind === 'rich' ? ' in a <Trans>' : '';
    lines.push(`  ${entry.file}:${entry.line}  ${at}"${entry.text}"${how}`);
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
