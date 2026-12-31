import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { walk, type AstNode, type NodeOf } from '../scan/ast';
import { addImports, names, openEdit, save, unwrapped, type Edit } from '../scan/edit';
import type { Wiring } from './wire';

const GUIDE = 'https://verbaly.dev/docs/frameworks/react#next';
const EXTENSIONS = ['tsx', 'jsx', 'js'];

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
  // a static export has no request to read, and a [locale] tree takes its language from the url
  const fixed =
    /\boutput\b(?!:\s*['"]standalone['"])/.test(config) || dirs.some((dir) => dir.includes('/['));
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
  // dynamic and instant are the author's word on when the page may read the request
  const taken = ['locale', 'props', 'getRequestLocale', 'localeDirection', 'dynamic', 'instant'];
  if (taken.some((name) => names(edit, name))) return undefined;
  const layout = edit.body.find((node) => node.type === 'ExportDefaultDeclaration');
  const fn = layout?.type === 'ExportDefaultDeclaration' ? layout.declaration : undefined;
  if (!layout || fn?.type !== 'FunctionDeclaration') return undefined;
  // a client layout has no request, and a cached one may not read it
  const directives = [...edit.directives, ...fn.body.directives.map((entry) => entry.value.value)];
  if (directives.some((directive) => /^use (?:client|cache)/.test(directive))) return undefined;
  const returns = fn.body.body.filter((node) => node.type === 'ReturnStatement');
  const html = returns.length === 1 ? unwrapped(returns[0]!.argument) : undefined;
  if (html?.type !== 'JSXElement' || tagOf(html) !== 'html') return undefined;
  const body = bodyOf(html);
  if (!body?.closingElement || !setLanguage(edit, html)) return undefined;

  const { s } = edit;
  s.appendLeft(body.openingElement.end, '<VerbalyProvider {...props}>');
  s.appendRight(body.closingElement.start, '</VerbalyProvider>');
  const at = returns[0]!.start;
  const indent = /^[ \t]*/.exec(code.slice(code.lastIndexOf('\n', at) + 1, at))![0];
  const line = (text: string): string => `${text}\n${indent}`;
  s.appendLeft(
    at,
    line('const locale = await getRequestLocale();') +
      line('const props = await getVerbalyProps();'),
  );
  if (!fn.async) s.appendLeft(fn.start, 'async ');
  if (cached) {
    s.appendLeft(
      layout.start,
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

// all of it goes inside: a header beside the page may be a Client Component that translates
function bodyOf(html: AstNode): NodeOf<'JSXElement'> | undefined {
  const found: NodeOf<'JSXElement'>[] = [];
  walk(html, (node) => {
    if (node.type === 'JSXElement' && tagOf(node) === 'body') found.push(node);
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
