import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { identifierName, importedName, walk, type AstNode, type NodeOf } from '../scan/ast';
import { addImports, inUse, openEdit, save, unwrapped, type Edit } from '../scan/edit';
import { callsHook } from '../scan/bind';
import type { Wiring } from './wire';

const GUIDE = 'https://verbaly.dev/docs/frameworks/react#next';
const EXTENSIONS = ['tsx', 'jsx', 'js'];
// a folder that says the language of its pages, or may: app/[page] is the name of a page
const LANGUAGE = /\/\[+\.*(?:loc|lang|lng|l\]|i18n|intl|cultur|country|region|market)/i;
// and one named any other way, where its own files speak of a language
const SPEAKS = /\b(?:locales?|lang|languages?|dictionar(?:y|ies)|i18n|hreflang)\b/i;

// the root layout hands the language and its catalog to every Client Component under it
export function wireLayout(root: string, configFile: string, out: Wiring): void {
  const app = ['app', 'src/app'].find((dir) => existsSync(join(root, dir)));
  const byHand = (where: string): void => {
    out.steps.push(`add VerbalyProvider to ${where}: ${GUIDE}`);
  };
  if (!app) {
    out.steps.push(
      `this project has no app folder, and Verbaly works with the App Router: ${GUIDE}`,
    );
    return;
  }
  // the language in the url puts the root layout inside its folder: app/[locale]/layout.tsx
  const dirs = [app, ...readdirSync(join(root, app)).map((name) => `${app}/${name}`)];
  const layouts = dirs
    .flatMap((dir) => EXTENSIONS.map((ext) => `${dir}/layout.${ext}`))
    .filter((path) => existsSync(join(root, path)));
  const read = (path: string): string => readFileSync(join(root, path), 'utf8');
  // what a provider needs, in the layout or handed to a component of theirs that renders it
  if (layouts.some((path) => /\b(?:VerbalyProvider|getVerbalyProps)\b/.test(read(path)))) return;
  const file = layouts.find((path) => path.startsWith(`${app}/layout.`));
  if (!file) return byHand('your root layout');
  const code = read(file);
  const config = readFileSync(join(root, configFile), 'utf8');
  const saysLanguage = (dir: string): boolean =>
    LANGUAGE.test(dir) ||
    (dir.includes('/[') &&
      ['layout', 'page'].some((name) =>
        EXTENSIONS.map((ext) => `${dir}/${name}.${ext}`)
          .filter((path) => existsSync(join(root, path)))
          .some((path) => SPEAKS.test(read(path))),
      ));
  // a static export has no request to read, and a [locale] tree takes its language from the url
  const fixed = /\boutput\b(?!:\s*['"]standalone['"])/.test(config) || dirs.some(saysLanguage);
  const cached = /\bcacheComponents\b(?!['"]?:\s*false)/.test(config);
  // the export that lets a cached app read the request in its layout came with 16.3
  const known = !cached || (/cacheComponents['"]?:\s*true/.test(config) && allowsInstant(root));
  const next = fixed || !known ? undefined : editLayout(code, cached);
  if (save(join(root, file), next, code)) out.edited.push(file);
  else byHand(file);
}

function allowsInstant(root: string): boolean {
  try {
    const { version } = JSON.parse(
      readFileSync(join(root, 'node_modules', 'next', 'package.json'), 'utf8'),
    ) as { version: string };
    const [major = 0, minor = 0] = version.split('.').map(Number);
    return major > 16 || (major === 16 && minor >= 3);
  } catch {
    return false;
  }
}

function editLayout(code: string, cached: boolean): string | undefined {
  const edit = openEdit(code, true);
  if (!edit) return undefined;
  // the author's word on when the page may read the request
  const dynamic = optionOf(edit, 'dynamic');
  const instant = optionOf(edit, 'instant');
  if (!['', 'auto', 'force-dynamic'].includes(dynamic) || !['', 'false'].includes(instant)) {
    return undefined;
  }
  const props = ['props', 'verbaly'].find((name) => !inUse(edit, name));
  const taken = ['locale', 'getRequestLocale', 'getVerbalyProps', 'localeDirection'];
  if (!props || taken.some((name) => inUse(edit, name))) return undefined;
  const layout = edit.body.find((node) => node.type === 'ExportDefaultDeclaration');
  const found = layout && layoutOf(edit, layout);
  if (!found) return undefined;
  const { fn, body: block } = found;
  // a client layout has no request, and a cached one may not read it
  const directives = [...edit.directives, ...block.directives.map((entry) => entry.value.value)];
  if (directives.some((directive) => /^use (?:client|cache)/.test(directive))) return undefined;
  // it starts to wait, and what waits on the server can call no hook
  if (!fn.async && callsHook(block)) return undefined;
  const returns = block.body.filter((node) => node.type === 'ReturnStatement');
  const page = returns.length === 1 ? unwrapped(returns[0]!.argument) : undefined;
  // a provider of theirs may hold the page, and one picked when it runs is two pages
  if (page?.type !== 'JSXElement' && page?.type !== 'JSXFragment') return undefined;
  const html = onlyOne(page, 'html');
  const body = html && onlyOne(html, 'body');
  if (!body?.closingElement || !setLanguage(edit, html!)) return undefined;

  const { s } = edit;
  s.appendLeft(body.openingElement.end, `<VerbalyProvider {...${props}}>`);
  s.appendRight(body.closingElement.start, '</VerbalyProvider>');
  const at = returns[0]!.start;
  const indent = /^[ \t]*/.exec(code.slice(code.lastIndexOf('\n', at) + 1, at))![0];
  const line = (text: string): string => `${text}\n${indent}`;
  s.appendLeft(
    at,
    line('const locale = await getRequestLocale();') +
      line(`const ${props} = await getVerbalyProps();`),
  );
  if (!fn.async) {
    s.appendLeft(fn.start, 'async ');
    const type = fn.returnType?.type === 'TSTypeAnnotation' && fn.returnType.typeAnnotation;
    if (type) {
      s.appendLeft(type.start, 'Promise<');
      s.appendRight(type.end, '>');
    }
  }
  if (cached && !instant) {
    s.appendLeft(
      layout!.start,
      '// the language comes from the request, so this layout renders on each one\nexport const instant = false;\n\n',
    );
  }
  addImports(edit, [
    ['{ getRequestLocale, getVerbalyProps }', '@verbaly/next/server'],
    ['{ VerbalyProvider }', '@verbaly/next/client'],
    ['{ localeDirection }', 'verbaly'],
  ]);
  return s.toString();
}

function tagOf(element: NodeOf<'JSXElement'>): string {
  const { name } = element.openingElement;
  return name.type === 'JSXIdentifier' ? name.name : '';
}

// what the file sets a page option to: '' for nothing, '?' where only running it would tell
function optionOf(edit: Edit, option: string): string {
  for (const node of edit.body) {
    if (node.type !== 'ExportNamedDeclaration') continue;
    for (const spec of node.specifiers) {
      if (spec.type === 'ExportSpecifier' && importedName(spec.exported) === option) return '?';
    }
    if (node.declaration?.type !== 'VariableDeclaration') continue;
    for (const { id, init } of node.declaration.declarations) {
      if (identifierName(id) !== option) continue;
      const value = unwrapped(init);
      const plain = value?.type === 'StringLiteral' || value?.type === 'BooleanLiteral';
      return plain ? String(value.value) : '?';
    }
  }
  return '';
}

interface Layout {
  fn: NodeOf<'FunctionDeclaration' | 'FunctionExpression' | 'ArrowFunctionExpression'>;
  body: NodeOf<'BlockStatement'>;
}

// the function the file exports, in place or by its name; a type written on the name would not wait
function layoutOf(edit: Edit, exported: AstNode): Layout | undefined {
  let fn = exported.type === 'ExportDefaultDeclaration' ? exported.declaration : undefined;
  if (fn?.type === 'Identifier') {
    const { name } = fn;
    fn = undefined;
    for (const node of edit.body) {
      if (node.type === 'FunctionDeclaration' && identifierName(node.id) === name) fn = node;
      if (node.type !== 'VariableDeclaration' || node.kind !== 'const') continue;
      for (const { id, init } of node.declarations) {
        if (id.type === 'Identifier' && id.name === name && !id.typeAnnotation && init) fn = init;
      }
    }
  }
  if (
    fn?.type !== 'FunctionDeclaration' &&
    fn?.type !== 'FunctionExpression' &&
    fn?.type !== 'ArrowFunctionExpression'
  ) {
    return undefined;
  }
  return fn.body.type === 'BlockStatement' ? { fn, body: fn.body } : undefined;
}

// all of the body goes inside: a header beside the page may be a Client Component that translates
function onlyOne(inside: AstNode, tag: string): NodeOf<'JSXElement'> | undefined {
  const found: NodeOf<'JSXElement'>[] = [];
  walk(inside, (node) => {
    if (node.type === 'JSXElement' && tagOf(node) === tag) found.push(node);
  });
  return found.length === 1 ? found[0] : undefined;
}

// a lang written as text gives way; one that is computed already belongs to somebody
function setLanguage(edit: Edit, html: NodeOf<'JSXElement'>): boolean {
  const opening = html.openingElement;
  const attribute = (name: string): NodeOf<'JSXAttribute'> | undefined => {
    const found = opening.attributes.find(
      (entry) => entry.type === 'JSXAttribute' && entry.name.name === name,
    );
    return found?.type === 'JSXAttribute' ? found : undefined;
  };
  const lang = attribute('lang');
  if (attribute('dir') || (lang && lang.value?.type !== 'StringLiteral')) return false;
  const text = 'lang={locale} dir={localeDirection(locale)}';
  if (lang) edit.s.overwrite(lang.start, lang.end, text);
  else edit.s.appendLeft(opening.name.end, ` ${text}`);
  return true;
}
