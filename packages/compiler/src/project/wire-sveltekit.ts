import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { names, openEdit, save } from '../scan/edit';
import type { Wiring } from './wire';

const GUIDE = 'https://verbaly.dev/docs/frameworks/svelte#sveltekit';

interface Piece {
  // without its extension where the project picks .ts or .js
  path: string;
  // what says it is there already
  mark: string;
  fresh?: string;
  edit?(code: string): string | undefined;
}

const PIECES: Piece[] = [
  {
    path: 'src/app.html',
    mark: '%verbaly.lang%',
    edit: (code) => {
      const tag = /<html(?: lang="[\w-]*")?(?=[\s>])(?![^>]*\s(?:lang|dir)=)/.exec(
        blankComments(code),
      );
      if (!tag) return undefined;
      const rest = code.slice(tag.index + tag[0].length);
      return `${code.slice(0, tag.index)}<html lang="%verbaly.lang%" dir="%verbaly.dir%"${rest}`;
    },
  },
  {
    path: 'src/app.d.ts',
    mark: 'verbalyLocale',
    fresh: `declare global {
  namespace App {
    interface Locals {
      verbalyLocale: string;
    }
  }
}

export {};
`,
    edit: (code) =>
      swap(
        code,
        /^([ \t]*)\/\/ interface Locals \{\}/m,
        '$1interface Locals {\n$1\tverbalyLocale: string;\n$1}',
      ) ?? swap(code, /^([ \t]*)interface Locals \{[ \t]*$/m, '$&\n$1\tverbalyLocale: string;'),
  },
  {
    path: 'src/hooks.server',
    mark: 'verbalyHandle',
    fresh: `import { verbalyHandle } from '@verbaly/sveltekit';
import { locales, routing } from 'verbaly/app';

export const handle = verbalyHandle({ locales, routing });
`,
  },
  {
    path: 'src/routes/+layout.server',
    mark: 'verbalyLocale',
    fresh: 'export const load = ({ locals }) => ({ locale: locals.verbalyLocale });\n',
  },
  {
    path: 'src/routes/+layout',
    mark: 'createRequestInstance',
    fresh: `import { createRequestInstance } from 'verbaly/app';

export const load = async ({ data }) => ({
  ...data,
  verbaly: await createRequestInstance(data.locale),
});
`,
  },
  {
    path: 'src/routes/+layout.svelte',
    mark: 'provideVerbaly',
    fresh: `<script>
  import { provideVerbaly } from '@verbaly/svelte';

  let { data, children } = $props();
  // svelte-ignore state_referenced_locally
  provideVerbaly(data.verbaly);
</script>

{@render children()}
`,
    edit: editLayout,
  },
];

// each request answers in its visitor's language, from the hook down to the layout
export function wireSvelteKit(root: string, _config: string, out: Wiring): void {
  const ext = existsSync(join(root, 'tsconfig.json')) ? '.ts' : '.js';
  const writes: { path: string; next: string; before?: string }[] = [];
  for (const piece of PIECES) {
    const named = /\.(html|ts|svelte)$/.test(piece.path);
    // a hook may be a folder, and SvelteKit reads that one first
    const paths = named
      ? [piece.path]
      : ['/index.ts', '/index.js', '.ts', '.js'].map((end) => piece.path + end);
    const path = paths.find((file) => existsSync(join(root, file)));
    const before = path && readFileSync(join(root, path), 'utf8');
    if (before !== undefined && isThere(path!, before, piece.mark)) continue;
    const next = before === undefined ? piece.fresh : piece.edit?.(before);
    if (next === undefined) {
      // each piece reads what the one before it gives, so half of them would answer every page 500
      out.steps.push(`${path ?? piece.path} is yours, so the server side waits for you: ${GUIDE}`);
      return;
    }
    writes.push({ path: path ?? piece.path + (named ? '' : ext), next, before });
  }
  const failed = writes.findIndex(
    ({ path, next, before }) => !save(join(root, path), next, before),
  );
  if (failed >= 0) {
    for (const { path, before } of writes.slice(0, failed)) {
      if (before === undefined) rmSync(join(root, path), { force: true });
      else save(join(root, path), before);
    }
    out.steps.push(
      `${writes[failed]!.path} could not be written, so the server side waits: ${GUIDE}`,
    );
    return;
  }
  for (const { path, before } of writes)
    (before === undefined ? out.created : out.edited).push(path);
}

// a comment that names a piece connects nothing
function isThere(path: string, code: string, mark: string): boolean {
  const script = /\.[jt]s$/.test(path) ? openEdit(code) : undefined;
  if (script) return names(script, mark);
  const lines = blankComments(code).split('\n');
  return lines.some((line) => line.includes(mark) && !line.trimStart().startsWith('//'));
}

// each comment of the page as blanks, so everything else keeps its place
function blankComments(code: string): string {
  let out = '';
  let at = 0;
  for (;;) {
    const open = code.indexOf('<!--', at);
    if (open < 0) return out + code.slice(at);
    const close = code.indexOf('-->', open);
    const end = close < 0 ? code.length : close + 3;
    out += code.slice(at, open) + code.slice(open, end).replace(/[^\n]/g, ' ');
    at = end;
  }
}

function swap(code: string, from: RegExp, to: string): string | undefined {
  return from.test(code) ? code.replace(from, to) : undefined;
}

// the starter's props line, with or without its type: one spelled out is the author's to extend
function editLayout(code: string): string | undefined {
  const script = /<script(?: lang="ts")?>\r?\n/.exec(code);
  const props = /^([ \t]*)let \{ children \}(: \w+)? = \$props\(\);[ \t]*$/m.exec(code);
  if (!script || !props) return undefined;
  const pad = props[1]!;
  const lines = [
    `let { data, children }${props[2] ?? ''} = $props();`,
    '// svelte-ignore state_referenced_locally',
    'provideVerbaly(data.verbaly);',
  ].map((line) => pad + line);
  return code
    .replace(props[0], () => lines.join('\n'))
    .replace(
      script[0],
      () => `${script[0]}${pad}import { provideVerbaly } from '@verbaly/svelte';\n`,
    );
}
