import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadsAsModule, readScripts, type HostSetup } from '../config/host';
import {
  addImports,
  addToList,
  configObject,
  exported,
  names,
  openEdit,
  save,
  useOf,
  type Edit,
  type Use,
} from '../scan/edit';
import { wireLayout } from './wire-next';
import { wireSvelteKit } from './wire-sveltekit';

// one file init connects, or the line a person writes where it would have to guess
export interface Wiring {
  created: string[];
  edited: string[];
  steps: string[];
}

export function wireHost(root: string, host: HostSetup): Wiring {
  const out: Wiring = { created: [], edited: [], steps: [] };
  const rule = CONFIGS[host.name];
  if (!rule) return { ...out, steps: [host.wire] };
  const file = wireConfig(root, host, rule, out);
  const inside = { next: wireLayout, sveltekit: wireSvelteKit }[host.name as string];
  if (!inside) return out;
  // what goes inside the app imports what the config provides: alone, it stops the build
  if (file) inside(root, file, out);
  else out.steps.push('npx verbaly init again once that is in: it connects the rest of the app');
  return out;
}

// the config that is connected now, by this run or by somebody before
function wireConfig(
  root: string,
  host: HostSetup,
  rule: ConfigRule,
  out: Wiring,
): string | undefined {
  const file = rule.extensions
    .map((ext) => `${rule.name}.${ext}`)
    .find((path) => existsSync(join(root, path)));
  if (file) {
    const code = readFileSync(join(root, file), 'utf8');
    const use = usedIn(code, host.pkg);
    if (use === 'used') return file;
    if (rule.module && !loadsAsModule(root, file)) {
      const named = file.replace(/\.c?([jt]s)$/, '.m$1');
      out.steps.push(
        `rename ${file} to ${named}, since the plugin is an ES module, and ${host.wire}`,
      );
      return undefined;
    }
    if (use === 'none' && save(join(root, file), rule.edit(code), code)) {
      out.edited.push(file);
      return file;
    }
  } else if (rule.fresh && (!rule.module || runsVite(root))) {
    const plain = existsSync(join(root, 'tsconfig.json')) ? 'ts' : 'mjs';
    const name = `${rule.name}.${plain}`;
    const path = rule.module && !loadsAsModule(root, name) ? `${rule.name}.mts` : name;
    if (save(join(root, path), rule.fresh)) {
      out.created.push(path);
      return path;
    }
  }
  out.steps.push(host.wire);
  return undefined;
}

// a file that does not parse is taken at its word: nobody edits it, and nobody is told to
function usedIn(code: string, pkg: string): Use {
  const edit = openEdit(code);
  return edit ? useOf(edit, pkg) : code.includes(pkg) ? 'used' : 'none';
}

// a script that runs vite itself, with no config named: electron-vite and the like read their own
function runsVite(root: string): boolean {
  return Object.values(readScripts(root)).some(
    (script) => /(?:^|[\s;&|])vite(?:\s|$)/.test(script) && !/\s(?:--config|-c)\b/.test(script),
  );
}

interface ConfigRule {
  name: string;
  extensions: string[];
  // undefined where it takes a person: the file is left as it is
  edit(code: string): string | undefined;
  // what to write in a project that has none, for a tool that runs without one
  fresh?: string;
  // Vite loads its config the way Node would, and our plugin ships as an ES module only
  module?: true;
}

// the order the tools look in, since a project with two runs the first
const SCRIPTS = ['js', 'mjs', 'ts', 'cjs', 'mts', 'cts'];

// an entry in one of the config's lists, imported when it is a call
function listEntry(
  list: string,
  item: string,
  from?: string,
): (code: string) => string | undefined {
  return (code) => {
    const edit = openEdit(code);
    const object = edit && configObject(edit, exported(edit));
    // the plugins ship as ES modules only, so a require of one is for a person to write
    if (!edit || !object || (from && !canImport(edit))) return undefined;
    if (!addToList(edit, object, list, item)) return undefined;
    if (from) addImports(edit, [['verbaly', from]]);
    return edit.s.toString();
  };
}

function canImport(edit: Edit): boolean {
  return !names(edit, 'verbaly') && !names(edit, 'require');
}

function wrapNext(code: string): string | undefined {
  const edit = openEdit(code);
  const config = edit && exported(edit);
  if (!edit || !config || names(edit, 'withVerbaly')) return undefined;
  // a function with a name is a statement, which no call takes in
  if (config.type === 'FunctionDeclaration' || config.type === 'ClassDeclaration') return undefined;
  edit.s.appendLeft(config.start, 'withVerbaly(');
  edit.s.appendRight(config.end, ')');
  if (edit.body.some((node) => node.type === 'ExportDefaultDeclaration')) {
    addImports(edit, [['{ withVerbaly }', '@verbaly/next']]);
  } else edit.s.prepend("const { withVerbaly } = require('@verbaly/next');\n");
  return edit.s.toString();
}

const VITE: ConfigRule = {
  name: 'vite.config',
  module: true,
  extensions: SCRIPTS,
  edit: listEntry('plugins', 'verbaly()', '@verbaly/vite'),
  fresh: `import { defineConfig } from 'vite';
import verbaly from '@verbaly/vite';

export default defineConfig({
  plugins: [verbaly()],
});
`,
};

// webpack, Rollup, esbuild and Rspack take a config of any shape, so theirs stays a step
const CONFIGS: Partial<Record<HostSetup['name'], ConfigRule>> = {
  vite: VITE,
  sveltekit: VITE,
  next: {
    name: 'next.config',
    extensions: ['js', 'mjs', 'ts', 'mts'],
    edit: wrapNext,
    fresh: `import { withVerbaly } from '@verbaly/next';

export default withVerbaly({});
`,
  },
  nuxt: {
    name: 'nuxt.config',
    extensions: SCRIPTS,
    edit: listEntry('modules', "'@verbaly/nuxt'"),
  },
  astro: {
    name: 'astro.config',
    extensions: SCRIPTS,
    edit: listEntry('integrations', 'verbaly()', '@verbaly/astro'),
  },
};
