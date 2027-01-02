import { isAppModule } from '../util/ids';
import { stableKey } from '../util/key';
import {
  cookedValue,
  FUNCTIONS,
  identifierName,
  importedName,
  lineOf,
  parseModule,
  staticString,
  walk,
  type AstNode,
  type NodeOf,
} from './ast';
import { patternNames, readScopes, SCOPED, type NamedScope, type Scope } from './scopes';

export interface TaggedParam {
  name: string;
  start: number;
  end: number;
  // the value is JSX, and a message shows an element as [object Object]
  element?: true;
}

export interface TransComponent {
  name: string;
  source: string;
}

export interface TaggedMessage {
  key: string;
  message: string;
  params: TaggedParam[];
  start: number;
  end: number;
  line: number;
  tagStart: number;
  tagEnd: number;
  file: string;
  // keep: the key of a list, written back as it was
  jsx?: { name: string; components: TransComponent[]; keep?: string };
  singleQuote?: boolean;
  // its key is its text's hash and its t or <Trans> is verbaly's own: the call can carry the text
  carries?: true;
  // and that t or <Trans> is one only a server has, so no page asks for the text
  server?: true;
}

export interface UsedKey {
  key: string;
  file: string;
  // a text never extracted (a t under another name) or another library's: prune keeps it, no more
  loose?: true;
}

// a named import the verbaly packages do not export: t comes from an instance, never from a package
export interface StrayImport {
  name: string;
  source: string;
  file: string;
}

// a tagged template on t under another name: never extracted, never rewritten, never translated
export interface MissedCall {
  name: string;
  file: string;
  start: number;
  line: number;
}

// a text the scan understands and cannot take out: it shows as the code writes it, everywhere
export interface SkippedText {
  file: string;
  start: number;
  line: number;
  // another t inside it, a <Trans> inside it, props that say how to render it, or no text
  why: 'nested' | 'trans' | 'props' | 'empty';
}

export interface Analysis {
  tagged: TaggedMessage[];
  usedKeys: UsedKey[];
  strayImports: StrayImport[];
  missed: MissedCall[];
  skipped?: SkippedText[];
  parseError?: string;
  // where the first adapter import starts: its hooks read verbaly/app's instance with no provider
  adapterImport?: number;
  // the file loads verbaly/app itself, under either name
  appImported?: true;
  // the groups it reads through scoped(t, prefix)
  scopes?: Scope[];
}

// babel's message carries the position but never the path: every caller adds the file itself
export function parseErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// what can load another module: an import, or an export that passes one on
type Loading = NodeOf<'ImportDeclaration' | 'ExportNamedDeclaration' | 'ExportAllDeclaration'>;

// the two fields that say types only, under babel's own names: a node has one of them or none
type Kinds = { type: string } & Partial<
  Pick<NodeOf<'ImportSpecifier'>, 'importKind'> & Pick<NodeOf<'ExportSpecifier'>, 'exportKind'>
>;

export interface AnalyzeOptions {
  tNames?: readonly string[];
  renamed?: readonly string[];
  // the scopes another block of the same component declared
  scoped?: readonly NamedScope[];
  // the names of a t of verbaly's its script declares, for the markup that reads them
  ours?: readonly string[];
}

const DEFAULT_T_NAMES: readonly string[] = ['t'];
const JSX_FILE_RE = /\.(?:[cm]?jsx?|tsx)$/;

// a key module declares what a call site would otherwise pass as a literal the scanner can read
const DEFINE_KEYS = 'defineKeys';

export function analyze(code: string, file: string, options: AnalyzeOptions = {}): Analysis {
  return analyzeScript(code, file, options).analysis;
}

// a tagged template or a call on a name other than t, judged once every binding is known
type Candidate =
  | { kind: 'tag'; node: NodeOf<'TaggedTemplateExpression'> }
  | { kind: 'call'; name: string; key: string };

// the analysis plus the names t was renamed to and its scopes, which an SFC hands to its markup
export function analyzeScript(
  code: string,
  file: string,
  options: AnalyzeOptions = {},
): { analysis: Analysis; renamed: string[]; scoped: NamedScope[]; ours: string[] } {
  const names = new Set(options.tNames ?? DEFAULT_T_NAMES);
  const ast = parseModule(code, JSX_FILE_RE.test(file));

  const tagged: TaggedMessage[] = [];
  const usedKeys: UsedKey[] = [];
  const strayImports: StrayImport[] = [];
  const skipped: SkippedText[] = [];
  const skip = (node: AstNode, why: SkippedText['why']): void => {
    skipped.push({ file, start: node.start, line: lineOf(node), why });
  };
  const bindings = new Bindings(names);
  const candidates: Candidate[] = [];
  const asked: { used: UsedKey; name: string; at: number }[] = [];
  let adapterImport: number | undefined;
  let appImported = false;

  // an import or an `export … from`: a file that passes an adapter on loads it for its importers
  const noteLoad = (node: Loading): void => {
    const source = node.source?.value;
    if (typeof source !== 'string' || !loadsAtRuntime(node)) return;
    if (isAppModule(source)) appImported = true;
    else if (ADAPTER_SOURCE.test(source)) adapterImport ??= node.start;
  };

  // imports are hoisted, and where a name came from decides what the rest of the file means
  for (const node of ast.program.body) {
    if (node.type === 'ImportDeclaration') {
      collectStrayImports(node, file, strayImports);
      bindings.addImport(node);
      noteLoad(node);
    } else if (node.type === 'ExportNamedDeclaration' || node.type === 'ExportAllDeclaration') {
      noteLoad(node);
    }
  }
  const ownTrans = !bindings.other(TRANS);

  const program: AstNode = ast.program;
  const scoped = readScopes(program, bindings.named(SCOPED), options.scoped);
  // visited parents first, so the last function that holds a node is the one it sits in
  const functions: AstNode[] = [];
  const scopeOf = (node: AstNode): AstNode => {
    for (let i = functions.length - 1; i >= 0; i--) {
      if (node.start >= functions[i]!.start && node.end <= functions[i]!.end) return functions[i]!;
    }
    return program;
  };

  walk(program, (node) => {
    if (FUNCTIONS.has(node.type)) {
      functions.push(node);
      bindings.addParams(node);
    }
    if (node.type === 'VariableDeclarator') {
      bindings.addDeclarator(node, scopeOf(node));
    } else if (node.type === 'TaggedTemplateExpression') {
      const tag = node.tag;
      const explicit = explicitId(tag, names);
      if (!explicit && !isTReference(tag, names)) {
        candidates.push({ kind: 'tag', node });
        return;
      }
      const quasi = node.quasi;
      const message = buildMessage(code, quasi, names);
      if (!message) return skip(node, 'nested');
      // '' in a catalog is an untranslated text: taking it out would clear what the key says
      if (message.text === '') {
        if (explicit) usedKeys.push({ key: explicit.key, file, loose: true });
        return skip(node, 'empty');
      }
      tagged.push({
        key: explicit ? explicit.key : stableKey(message.text),
        message: message.text,
        params: message.params,
        start: node.start,
        end: node.end,
        line: lineOf(node),
        tagStart: explicit ? explicit.refStart : tag.start,
        tagEnd: explicit ? explicit.refEnd : tag.end,
        file,
        ...(!explicit && { carries: true }),
      });
    } else if (node.type === 'CallExpression') {
      if (scoped.owns(node)) return;
      const callee = node.callee;
      const args = node.arguments;
      if (callee.type === 'Identifier' && callee.name === DEFINE_KEYS) {
        collectDeclaredKeys(args[0], file, usedKeys);
        return;
      }
      if (!isTReference(callee, names)) {
        const key = callee.type === 'Identifier' ? staticString(args[0]) : undefined;
        if (key !== undefined)
          candidates.push({ kind: 'call', name: (callee as NodeOf<'Identifier'>).name, key });
        return;
      }
      const key = staticString(args[0]);
      if (key === undefined) return;
      const used: UsedKey = { key, file };
      usedKeys.push(used);
      if (callee.type === 'Identifier') asked.push({ used, name: callee.name, at: callee.start });
    } else if (ownTrans && node.type === 'JSXElement') {
      handleTrans(code, node, file, tagged, usedKeys, names, (why) => skip(node, why));
    }
  });

  // a tagged t of Lingui or ttag is theirs to compile: rewriting it breaks a page that worked
  const foreignAt = (at: number): boolean =>
    [...names].some((name) => code.startsWith(name, at) && bindings.foreign(name, at));
  const kept = tagged.filter((entry) => {
    const name = code.slice(entry.tagStart, entry.tagEnd);
    return entry.jsx || !names.has(name) || !bindings.foreign(name, entry.tagStart);
  });
  if (kept.length < tagged.length) tagged.splice(0, tagged.length, ...kept);
  const onTag = new Set<SkippedText['why']>(['nested', 'empty']);
  const ours = skipped.filter((entry) => !onTag.has(entry.why) || !foreignAt(entry.start));

  const given = new Set(options.ours);
  const oursTrans = bindings.named(TRANS, CARRIES_TEXT).has(TRANS);
  const serverTrans = bindings.named(TRANS, SERVER_ONLY).has(TRANS);
  for (const entry of tagged) {
    if (!entry.carries) continue;
    const name = code.slice(entry.tagStart, entry.tagEnd);
    const known = entry.jsx ? oursTrans : (bindings.ours(name, entry.tagStart) ?? given.has(name));
    if (!known) delete entry.carries;
    else if (entry.jsx ? serverTrans : bindings.onServer(name, entry.tagStart)) entry.server = true;
  }

  const renamed = bindings.renamed(options.renamed);
  // the t may be another library's, whose own catalogs hold the key
  for (const { used, name, at } of asked) if (bindings.foreign(name, at)) used.loose = true;
  const missed: MissedCall[] = [];
  for (const candidate of candidates) {
    // a key read under another name is still a key someone wrote: prune keeps it, check knows it
    if (candidate.kind === 'call') {
      if (renamed.has(candidate.name)) usedKeys.push({ key: candidate.key, file });
      continue;
    }
    const { node } = candidate;
    const name = renamedTag(node.tag, renamed);
    if (!name) continue;
    missed.push({ name, file, start: node.start, line: lineOf(node) });
    // never extracted, yet its translation has to outlive prune until the binding is named t
    const key = missedKey(code, node, names);
    if (key !== undefined) usedKeys.push({ key, file, loose: true });
  }

  for (const key of scoped.keys) usedKeys.push({ key, file });

  const analysis: Analysis = { tagged, usedKeys, strayImports, missed };
  if (ours.length > 0) analysis.skipped = ours;
  if (scoped.scopes.length > 0) analysis.scopes = scoped.scopes;
  if (adapterImport !== undefined) analysis.adapterImport = adapterImport;
  if (appImported) analysis.appImported = true;
  // what a script declares at its top is what its markup reads
  const handed = [...names].filter((name) => bindings.ours(name));
  return { analysis, renamed: [...renamed], scoped: scoped.named, ours: handed };
}

// the adapters whose hooks fall back to verbaly/app's instance; a server entry takes one passed in
const ADAPTER_SOURCE = /^@verbaly\/(?:react|vue|svelte)(?:\/Trans\.svelte)?$/;

// what survives compilation: not `import type`, not `export type`, and not `{ type X }` alone
function loadsAtRuntime(node: Kinds & { specifiers?: Kinds[] }): boolean {
  if (node.importKind === 'type' || node.exportKind === 'type') return false;
  const specifiers = node.specifiers ?? [];
  if (specifiers.length === 0) return true;
  return specifiers.some((spec) => spec.importKind !== 'type' && spec.exportKind !== 'type');
}

// the i18n libraries a project migrating in parts still imports a t or a Trans from
export const OTHER_I18N =
  /^(?:i18next|react-i18next|next-i18next|next-intl|use-intl|next-translate|vue-i18n|ttag|@tolgee\/[\w-]+|@lingui\/[\w-]+)(?:\/.*)?$/;
const TRANS = 'Trans';
// the <Trans> that reads the text its call carries: only jsx is written back with one
const CARRIES_TEXT = /^@verbaly\/(?:react|next)(?:\/|$)/;
// it reads the request, so Next refuses it in a file a browser loads
const SERVER_ONLY = /^@verbaly\/next\/server$/;

// what hands out verbaly's t: the core and every adapter; isAppModule covers the project's
export const VERBALY_SOURCE = /^(?:verbaly|@verbaly\/[\w-]+(?:\/[\w-]+)*)$/;

// how each factory hands out t: useT() returns it, getT() resolves to it
const T_FACTORIES = new Map([
  ['useT', 'call'],
  ['getT', 'await'],
]);

// instance factories whose result carries t, for const { t: x } = useVerbaly() with no import
const INSTANCE_FACTORIES = new Set(['useVerbaly', 'getVerbaly']);

// a declaration, with the function (or the program) it was written in
interface Declared {
  name: string;
  init: AstNode;
  scope: AstNode;
}

// what hands out a t in this file, judged by where each name was imported from
class Bindings {
  private imports = new Map<string, { source: string; imported: string }>();
  private direct = new Set<string>();
  private declared: Declared[] = [];
  private destructured: Declared[] = [];
  private params: { name: string; scope: AstNode }[] = [];

  constructor(private names: ReadonlySet<string>) {}

  addImport(node: NodeOf<'ImportDeclaration'>): void {
    const source = node.source.value;
    if (typeof source !== 'string') return;
    for (const spec of node.specifiers) {
      const local = identifierName(spec.local);
      if (!local) continue;
      const imported = spec.type === 'ImportSpecifier' ? importedName(spec.imported) : spec.type;
      this.imports.set(local, { source, imported });
      if (isAppModule(source) && imported === 't') this.direct.add(local);
    }
  }

  addDeclarator(node: NodeOf<'VariableDeclarator'>, scope: AstNode): void {
    const id = node.id;
    const init = node.init;
    if (!init) return;
    if (id.type === 'Identifier') {
      this.declared.push({ name: id.name, init, scope });
      return;
    }
    if (id.type !== 'ObjectPattern') return;
    for (const property of id.properties) {
      if (property.type !== 'ObjectProperty' || property.computed) continue;
      if (identifierName(property.key) !== 't') continue;
      const value = property.value;
      // { t: x = fallback } binds x all the same
      const target = value.type === 'AssignmentPattern' ? value.left : value;
      const name = identifierName(target);
      if (name) this.destructured.push({ name, init, scope });
    }
  }

  addParams(node: AstNode): void {
    for (const param of (node as NodeOf<'ArrowFunctionExpression'>).params) {
      for (const { name } of patternNames(param)) {
        if (this.names.has(name)) this.params.push({ name, scope: node });
      }
    }
  }

  // what the file calls an export of verbaly: its own name, or the one it was imported as
  named(exported: string, from = VERBALY_SOURCE): Set<string> {
    const out = new Set<string>();
    for (const [local, { source, imported }] of this.imports) {
      if (imported === exported && from.test(source)) out.add(local);
    }
    return out;
  }

  // the name was imported from another i18n library
  other(local: string): boolean {
    return OTHER_I18N.test(this.imports.get(local)?.source ?? '');
  }

  // whose the name is at that place: the nearest function that declares it wins over the import
  foreign(name: string, at: number): boolean {
    let theirs = this.other(name);
    let reach = Infinity;
    // a parameter is whatever its caller passes, never the import it hides
    for (const { name: bound, scope } of this.params) {
      if (bound !== name || at < scope.start || at >= scope.end) continue;
      theirs = false;
      reach = Math.min(reach, scope.end - scope.start);
    }
    for (const { name: bound, init, scope } of [...this.declared, ...this.destructured]) {
      if (bound !== name || at < scope.start || at >= scope.end) continue;
      if (scope.end - scope.start >= reach) continue;
      reach = scope.end - scope.start;
      const inner = init.type === 'AwaitExpression' ? init.argument : init;
      const read = inner.type === 'CallExpression' ? inner.callee : inner;
      theirs = this.other(identifierName(read));
    }
    return theirs;
  }

  // whether the t there (at the top with no place) is verbaly's: undefined where no line here says
  ours(name: string, at?: number): boolean | undefined {
    // $t reads the store t holds
    const read = name.replace(/^\$/, '');
    const bound = this.nearest(read, at);
    if (bound) return bound.gives?.() ?? false;
    const found = this.imports.get(read);
    return found && isAppModule(found.source) && found.imported === 't';
  }

  // the t there is what getT() or getVerbaly() of a server hands out
  onServer(name: string, at: number): boolean {
    const init = this.nearest(name, at)?.init;
    const inner = init?.type === 'AwaitExpression' ? init.argument : init;
    const read = inner?.type === 'CallExpression' ? inner.callee : undefined;
    return SERVER_ONLY.test(this.imports.get(identifierName(read))?.source ?? '');
  }

  // the declaration that says what the name is there, or an empty one for a parameter
  private nearest(
    read: string,
    at?: number,
  ): { init?: AstNode; gives?: () => boolean } | undefined {
    let found: { init?: AstNode; gives?: () => boolean } | undefined;
    let reach = Infinity;
    const nearer = (bound: string, scope: AstNode): boolean => {
      const holds =
        at === undefined ? scope.type === 'Program' : at >= scope.start && at < scope.end;
      if (bound !== read || !holds) return false;
      if (scope.end - scope.start >= reach) return false;
      reach = scope.end - scope.start;
      return true;
    };
    for (const { name: bound, init, scope } of this.declared) {
      if (nearer(bound, scope)) found = { init, gives: () => this.handsOutT(init) };
    }
    for (const { name: bound, init, scope } of this.destructured) {
      if (nearer(bound, scope)) found = { init, gives: () => this.carriesT(init) };
    }
    // a parameter is whatever its caller passes: a wrapper may take a key and its values alone
    for (const { name: bound, scope } of this.params) if (nearer(bound, scope)) found = {};
    return found;
  }

  renamed(seed: readonly string[] = []): Set<string> {
    const out = new Set(seed);
    const add = (name: string): void => {
      if (this.names.has(name)) return;
      out.add(name);
      // a svelte store is read as $name, the way t itself is read as $t
      if (this.names.has('$t')) out.add(`$${name}`);
    };
    for (const name of this.direct) add(name);
    for (const { name, init } of this.declared) if (this.handsOutT(init)) add(name);
    for (const { name, init } of this.destructured) if (this.carriesT(init)) add(name);
    return out;
  }

  // useT() or await getT(), imported from verbaly or not imported at all (a Nuxt auto-import)
  private handsOutT(init: AstNode): boolean {
    const awaited = init.type === 'AwaitExpression';
    const call = awaited ? init.argument : init;
    if (call.type !== 'CallExpression') return false;
    const origin = this.origin(identifierName(call.callee));
    if (origin.verbaly === false) return false;
    const how = T_FACTORIES.get(origin.imported);
    return how !== undefined && (how === 'await') === awaited;
  }

  // { t: x } reads from something verbaly handed out, or from an auto-imported instance factory
  private carriesT(init: AstNode): boolean {
    const inner = init.type === 'AwaitExpression' ? init.argument : init;
    const read = inner.type === 'CallExpression' ? inner.callee : inner;
    const name = identifierName(read);
    if (!name) return false;
    const origin = this.origin(name);
    return origin.verbaly ?? INSTANCE_FACTORIES.has(name);
  }

  private origin(local: string): { verbaly: boolean | undefined; imported: string } {
    const found = this.imports.get(local);
    if (!found) return { verbaly: undefined, imported: local };
    const verbaly = VERBALY_SOURCE.test(found.source) || isAppModule(found.source);
    return { verbaly, imported: found.imported };
  }
}

// x`…` or x.id('…')`…` where x is a renamed t
function renamedTag(tag: AstNode, renamed: ReadonlySet<string>): string | undefined {
  if (renamed.size === 0) return undefined;
  const name = identifierName(tag);
  if (renamed.has(name)) return name;
  const call = idCall(tag);
  if (!call) return undefined;
  const object = identifierName(call.object);
  return renamed.has(object) ? object : undefined;
}

// x.id('…'): what the id hangs from, and its key when the one argument is a literal
function idCall(tag: AstNode): { object: AstNode; key: string | undefined } | undefined {
  if (tag.type !== 'CallExpression') return undefined;
  const callee = tag.callee;
  if (callee.type !== 'MemberExpression' || callee.computed) return undefined;
  if (identifierName(callee.property) !== 'id') return undefined;
  const args = tag.arguments;
  return {
    object: callee.object,
    key: args.length === 1 ? staticString(args[0]) : undefined,
  };
}

// the key a tagged template on a renamed t would have had: its quoted id, or its text's hash
function missedKey(
  code: string,
  node: NodeOf<'TaggedTemplateExpression'>,
  names: ReadonlySet<string>,
): string | undefined {
  const tag = node.tag;
  // a renamed tag that is a call is x.id('…'), the only call renamedTag lets through
  if (tag.type === 'CallExpression') return idCall(tag)?.key;
  const message = buildMessage(code, node.quasi, names);
  return message ? stableKey(message.text) : undefined;
}

// every string leaf is a key: the call is the author saying so, and '' still means untranslated
function collectDeclaredKeys(node: AstNode | undefined, file: string, out: UsedKey[]): void {
  if (node?.type !== 'ObjectExpression') return;
  for (const property of node.properties) {
    if (property.type !== 'ObjectProperty') continue;
    const value = property.value;
    const key = staticString(value);
    if (key !== undefined) {
      if (key !== '') out.push({ key, file });
    } else if (value.type === 'ObjectExpression') {
      collectDeclaredKeys(value, file, out);
    }
  }
}

// the most plausible onboarding error: only the bundler used to complain, and never about verbaly
function collectStrayImports(
  node: NodeOf<'ImportDeclaration'>,
  file: string,
  out: StrayImport[],
): void {
  const source = node.source;
  // every entry of a package, @verbaly/react/server too: verbaly/app is the project's and passes
  if (typeof source.value !== 'string' || !VERBALY_SOURCE.test(source.value)) return;
  for (const spec of node.specifiers) {
    if (spec.type !== 'ImportSpecifier') continue;
    const imported = spec.imported;
    if (imported.type !== 'Identifier') continue;
    const name = imported.name;
    // both come from verbaly/app, which is the project's module and never a package export
    if (name === 't' || name === DEFINE_KEYS) out.push({ name, source: source.value, file });
  }
}

function handleTrans(
  code: string,
  node: NodeOf<'JSXElement'>,
  file: string,
  tagged: TaggedMessage[],
  usedKeys: UsedKey[],
  names: ReadonlySet<string>,
  skip: (why: SkippedText['why']) => void,
): void {
  const opening = node.openingElement;
  const nameNode = opening.name;
  if (nameNode.type !== 'JSXIdentifier' || nameNode.name !== TRANS) return;

  // the key of a list says nothing about the text, so it stays on the element written back
  const listKey = opening.attributes.find(
    (a) => a.type === 'JSXAttribute' && a.name.name === 'key',
  );
  const attrs = opening.attributes.filter((a) => a !== listKey);
  const idAttr = attrs.find(
    (a): a is NodeOf<'JSXAttribute'> => a.type === 'JSXAttribute' && a.name.name === 'id',
  );
  const children: AstNode[] | undefined = node.children;
  const push = (key: string, built: BuiltTrans, carries?: true) =>
    tagged.push({
      key,
      message: built.text,
      params: built.params,
      start: node.start,
      end: node.end,
      line: lineOf(node),
      tagStart: nameNode.start,
      tagEnd: nameNode.end,
      file,
      jsx: {
        name: nameNode.name,
        components: built.components,
        ...(listKey && { keep: code.slice(listKey.start, listKey.end) }),
      },
      ...(carries && { carries }),
    });

  if (idAttr) {
    const value = idAttr.value;
    const id = staticString(value);
    if (id === undefined) return;
    // a fixed id + children → extract under the explicit key, however the id is spelled
    if (attrs.length === 1 && children?.length) {
      const built = buildTransMessage(code, children, names);
      if (typeof built !== 'string' && built.text.trim()) {
        push(id, built);
        return;
      }
    }
    usedKeys.push({ key: id, file });
    return; // runtime-first, untouched
  }
  if (!children?.length) return;

  const built = buildTransMessage(code, children, names);
  if (typeof built === 'string') return skip(built);
  if (!built.text.trim()) return;
  if (attrs.length > 0) return skip('props'); // hand-written props → don't guess

  push(stableKey(built.text), built, true);
}

// t.id('key')`…` → explicit readable key
function explicitId(
  tag: AstNode,
  names: ReadonlySet<string>,
): { key: string; refStart: number; refEnd: number } | undefined {
  const call = idCall(tag);
  if (!call || !isTReference(call.object, names) || call.key === undefined) return undefined;
  return { key: call.key, refStart: call.object.start, refEnd: call.object.end };
}

export interface BuiltTrans {
  text: string;
  params: TaggedParam[];
  components: TransComponent[];
}

// what a <Trans> around these children says, or why it can say nothing
export function buildTransMessage(
  code: string,
  children: AstNode[],
  names: ReadonlySet<string>,
): BuiltTrans | 'nested' | 'trans' {
  const params: TaggedParam[] = [];
  const components: TransComponent[] = [];
  const takenParams = new Map<string, string>();
  const takenTags = new Map<string, string>();
  let stop: 'nested' | 'trans' = 'trans';

  function walkChildren(nodes: AstNode[]): string | undefined {
    let text = '';
    for (const child of nodes) {
      if (child.type === 'JSXText') {
        text += escapeRich(cleanJsxText(child.value));
      } else if (child.type === 'JSXExpressionContainer') {
        const expr = child.expression;
        if (expr.type === 'JSXEmptyExpression') continue;
        if (expr.type === 'StringLiteral') {
          text += escapeRich(expr.value);
          continue;
        }
        if (containsTaggedT(expr, names)) {
          stop = 'nested';
          return undefined; // overlap hazard
        }
        const source = code.slice(expr.start, expr.end);
        const name = uniqueName(deriveName(expr, params.length), source, takenParams);
        params.push(paramOf(name, expr));
        // <{tag}> closes into a tag once the value is in, so its bracket is text from here on
        text = `${text.replace(/<(?=\/?[\w-]*$)/, '&lt;')}{${name}}`;
      } else if (child.type === 'JSXFragment') {
        const inner = walkChildren(child.children);
        if (inner === undefined) return undefined;
        text += inner;
      } else if (child.type === 'JSXElement') {
        const opening = child.openingElement;
        const nameNode = opening.name;
        // <UI.Link> is named by its last word: the tag is only what the translator sees
        const last = nameNode.type === 'JSXMemberExpression' ? nameNode.property : nameNode;
        if (last.type !== 'JSXIdentifier' || last.name === TRANS) return undefined;
        if (last.name === 'Fragment' && opening.attributes.length === 0) {
          const inner = walkChildren(child.children);
          if (inner === undefined) return undefined;
          text += inner;
          continue;
        }
        const source = selfClosedSource(code, opening);
        const tag = uniqueName(last.name.toLowerCase(), source, takenTags);
        if (!components.some((c) => c.name === tag)) components.push({ name: tag, source });
        if (!child.closingElement) {
          text += `<${tag}/>`;
        } else {
          const inner = walkChildren(child.children);
          if (inner === undefined) return undefined;
          text += `<${tag}>${inner}</${tag}>`;
        }
      } else {
        return undefined; // spread children → bail
      }
    }
    return text;
  }

  const text = walkChildren(children);
  if (text === undefined) return stop;
  return { text, params, components };
}

// JSX text semantics: newline-indent boundaries removed, interior joins = one space
export function cleanJsxText(raw: string): string {
  const lines = raw.split(/\r\n|[\r\n]/);
  let out = '';
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i]!.replace(/\t/g, ' ');
    if (i !== 0) line = line.replace(/^ +/, '');
    if (i !== lines.length - 1) line = line.replace(/ +$/, '');
    if (!line) continue;
    if (out && i !== 0) out += ' ';
    out += line;
  }
  return out;
}

function selfClosedSource(code: string, opening: AstNode): string {
  const src = code.slice(opening.start, opening.end);
  return src.endsWith('/>') ? src : `${src.slice(0, -1).trimEnd()} />`;
}

// true if the subtree holds a t`…` / t.id('…')`…` that analyze would extract itself
function containsTaggedT(node: AstNode, names: ReadonlySet<string>): boolean {
  let found = false;
  walk(node, (n) => {
    if (n.type !== 'TaggedTemplateExpression') return;
    const tag = n.tag;
    if (isTReference(tag, names) || explicitId(tag, names)) found = true;
  });
  return found;
}

export function isTReference(node: AstNode, names: ReadonlySet<string>): boolean {
  if (node.type === 'Identifier') return names.has(node.name);
  if (node.type === 'MemberExpression' && !node.computed) {
    const prop = node.property;
    return prop.type === 'Identifier' && names.has(prop.name);
  }
  return false;
}

interface BuiltMessage {
  text: string;
  params: TaggedParam[];
}

// after `{${value}`, a variant (`| one:`) or a format right after the colon makes it a block
const BLOCK_TAIL = /^(?:\s*\|\s*[^\s|{}:]+\s*:|:[A-Za-z_][\w-]*)/;

function buildMessage(
  code: string,
  quasi: NodeOf<'TemplateLiteral'>,
  names: ReadonlySet<string>,
): BuiltMessage | undefined {
  const quasis = quasi.quasis;
  const expressions = quasi.expressions;
  const texts = quasis.map(cookedValue);
  const params: TaggedParam[] = [];
  const taken = new Map<string, string>();
  const tokens: Token[] = [];

  for (let i = 0; i < texts.length; i++) {
    const chunk = texts[i]!;
    const head = i < expressions.length && chunk.endsWith('{') && BLOCK_TAIL.test(texts[i + 1]!);
    // one at a time: spreading a long text into push() overflows the call stack
    for (const char of head ? chunk.slice(0, -1) : chunk) tokens.push(char);
    if (i === expressions.length) break;

    const expr = expressions[i];
    if (!expr) return undefined;
    // a nested t`…` would be extracted on its own: overlapping rewrites; bail the outer
    if (containsTaggedT(expr, names)) return undefined;
    const source = code.slice(expr.start, expr.end);
    const name = uniqueName(deriveName(expr, i), source, taken);
    params.push(paramOf(name, expr));
    tokens.push({ name, head });
  }

  let text = '';
  for (let k = 0; k < tokens.length; k++) {
    const token = tokens[k]!;
    if (typeof token === 'string') {
      text += token === '{' || token === '}' ? token + token : token;
    } else if (!token.head) {
      text += `{${token.name}}`;
    } else {
      // a block closes where the core's findClose closes it, and its body is catalog syntax
      const end = blockEnd(tokens, k, false) ?? blockEnd(tokens, k, true);
      // a block that never closes was never one: the template reads as text, with the key it had
      if (end === undefined) {
        const plain = texts.map(
          (chunk, i) => escapeText(chunk) + (params[i] ? `{${params[i].name}}` : ''),
        );
        return { text: plain.join(''), params };
      }
      for (let m = k; m <= end; m++) text += tokenText(tokens[m]!);
      k = end;
    }
  }
  return { text, params };
}

// a character of the template, or a ${…} value: `head` when it opens a block (`{${count} |`)
type Token = string | { name: string; head: boolean };

function tokenText(token: Token): string {
  if (typeof token === 'string') return token;
  return token.head ? `{${token.name}` : `{${token.name}}`;
}

// }} is an escaped brace unless reading it so leaves the block open, as core's findClose reads it
function blockEnd(tokens: Token[], start: number, pairs: boolean): number | undefined {
  let depth = 0;
  // a format block's head has no escapes: its first } closes it, and a } after that is text
  let head = true;
  for (let k = start; k < tokens.length; k++) {
    const token = tokens[k]!;
    if (typeof token !== 'string') {
      if (token.head) depth += 1;
    } else if (token === '|' && depth === 1) {
      head = false;
    } else if (token === '}' && head && depth === 1) {
      return k;
    } else if (token === '{' || token === '}') {
      if (tokens[k + 1] === token && (token === '{' || !(pairs && depth > 1))) {
        k += 1;
      } else {
        depth += token === '{' ? 1 : -1;
        if (depth === 0) return k;
      }
    }
  }
  return undefined;
}

// literal braces → escaped
function escapeText(text: string): string {
  return text.replace(/[{}]/g, (m) => m + m);
}

// a tag or an entity the author wrote as text (&lt;b&gt;): <Trans> would read it as markup
const TAG_AS_TEXT = /<(?=\/?[a-zA-Z][\w-]*\s*\/?>)/g;
const ENTITY_AS_TEXT = /&(?=(?:lt|gt|amp|#\d+|#[xX][0-9a-fA-F]+);)/g;

function escapeRich(text: string): string {
  return escapeText(text.replace(ENTITY_AS_TEXT, '&amp;').replace(TAG_AS_TEXT, '&lt;'));
}

function paramOf(name: string, expr: AstNode): TaggedParam {
  const param: TaggedParam = { name, start: expr.start, end: expr.end };
  walk(expr, (node) => {
    if (node.type === 'JSXElement' || node.type === 'JSXFragment') param.element = true;
  });
  return param;
}

function deriveName(expr: AstNode, index: number): string {
  if (expr.type === 'Identifier') return expr.name;
  if (expr.type === 'MemberExpression' && !expr.computed) {
    const prop = expr.property;
    if (prop.type === 'Identifier') return prop.name;
  }
  return `_${index}`;
}

function uniqueName(base: string, source: string, taken: Map<string, string>): string {
  let name = base;
  let n = 2;
  while (taken.has(name) && taken.get(name) !== source) {
    name = `${base}${n}`;
    n += 1;
  }
  taken.set(name, source);
  return name;
}
