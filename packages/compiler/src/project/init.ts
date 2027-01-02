import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  findConfigFile,
  loadConfigFile,
  resolveConfig,
  type VerbalyConfig,
} from '../config/config';
import { detectHost, installCommand, readDependencies, type Host } from '../config/host';
import { detectLibraries } from '../catalog/migrate';
import { isLocaleTag, suggestTag } from '../util/tag';
import { plainTexts } from '../scan/wrap';
import { counted, singleQuoted } from '../util/text';
import { relativePath } from '../util/path';
import { tellAgents } from './agents';
import { wireHost } from './wire';

export type { Host };

export interface InitOptions {
  root?: string;
  dir?: string;
  sourceLocale?: string;
  locales?: string[];
  // runs one install command in the project, false when it failed; without it they are steps
  install?: (command: string) => Promise<boolean>;
}

export interface InitResult {
  created: string[];
  skipped: string[];
  // packages this run installed, and files of the project it connected them in
  installed: string[];
  connected: string[];
  host: Host | undefined;
  configFile: string;
  next: string[];
  renamed: { from: string; to: string }[];
  refused: string[];
  // catalogs the project already had, which the new config points at instead of a fresh folder
  found?: string;
  // the AGENTS.md or CLAUDE.md that got a section on the cycle in this run
  agents: string[];
}

// where i18n libraries keep a <locale>.json per language: a project that moves keeps its texts
const CATALOG_DIRS = [
  'locales',
  'src/locales',
  'src/i18n/locales',
  'src/i18n',
  'i18n',
  'lang',
  'src/lang',
  'translations',
  'src/translations',
  'messages',
];

function existingCatalogs(root: string): string | undefined {
  return CATALOG_DIRS.find((dir) => {
    try {
      return readdirSync(join(root, dir)).some(
        (file) => file.endsWith('.json') && isLocaleTag(file.slice(0, -5)),
      );
    } catch {
      return false;
    }
  });
}

// what wrap would do with the texts the app has, said as it would do it
async function wrapStep(config: VerbalyConfig, coming: string[]): Promise<string | undefined> {
  const { all, ready } = await plainTexts(resolveConfig(config), coming);
  if (all === 0) return undefined;
  const has = `your app has ${counted(all, 'text')} in plain JSX: npx verbaly wrap`;
  const them = all === 1 ? 'it' : 'them';
  if (ready === all) return `${has} lists ${them}, --write prepares ${them}`;
  if (ready === 0) return `${has} lists ${them}, with the line each file needs first`;
  return `${has} --write prepares ${ready}, and names the line the others wait for`;
}

function isInstalled(root: string, name: string): boolean {
  return (
    Boolean(readDependencies(root)[name]) &&
    existsSync(join(root, 'node_modules', name, 'package.json'))
  );
}

function configSource(options: InitOptions, typescript: boolean): string {
  // a folder named l'app is a string like any other: quoted by hand, it closed at the apostrophe
  const fields = [`  sourceLocale: ${singleQuoted(options.sourceLocale ?? 'en')},`];
  if (options.locales?.length) {
    fields.push(`  locales: [${options.locales.map(singleQuoted).join(', ')}],`);
  }
  if (options.dir) fields.push(`  dir: ${singleQuoted(options.dir)},`);
  const body = `export default {\n${fields.join('\n')}\n}`;
  if (typescript) {
    return `import type { VerbalyConfig } from '@verbaly/compiler';\n\n${body} satisfies VerbalyConfig;\n`;
  }
  return `/** @type {import('@verbaly/compiler').VerbalyConfig} */\n${body};\n`;
}

export async function init(input: InitOptions = {}): Promise<InitResult> {
  const root = input.root ?? process.cwd();
  const created: string[] = [];
  const skipped: string[] = [];
  const renamed: InitResult['renamed'] = [];
  const refused: string[] = [];

  // only what was typed is corrected: a locale in a config file is the author's, doctor says so
  const typed = input.locales?.flatMap((locale) => {
    if (isLocaleTag(locale)) return [locale];
    const near = suggestTag(locale);
    if (near) renamed.push({ from: locale, to: near });
    else refused.push(locale);
    return near ? [near] : [];
  });
  // pt_BR,pt-BR is one locale once written right, and the config must not list it twice
  const locales = typed && [...new Set(typed)];
  let sourceLocale = input.sourceLocale;
  if (sourceLocale !== undefined && !isLocaleTag(sourceLocale)) {
    const near = suggestTag(sourceLocale);
    if (!near) {
      throw new Error(
        `[verbaly] "${sourceLocale}" is not a locale tag: pass --source with one like en or pt-BR`,
      );
    }
    renamed.push({ from: sourceLocale, to: near });
    sourceLocale = near;
  }
  const options: InitOptions = { ...input, locales, sourceLocale };

  const existing = findConfigFile(root);
  const typescript = existsSync(join(root, 'tsconfig.json'));
  const configFile = existing ?? (typescript ? 'verbaly.config.ts' : 'verbaly.config.mjs');
  // only a config written now looks around: one already there, or a --dir, said where they go
  const found = existing || options.dir ? undefined : existingCatalogs(root);
  if (existing) {
    skipped.push(existing);
  } else {
    // the default needs no line, so a found locales/ leaves the config as short as ever
    const dir = found === 'locales' ? undefined : found;
    writeFileSync(
      join(root, configFile),
      configSource({ ...options, dir: options.dir ?? dir }, typescript),
    );
    created.push(configFile);
  }

  // a config already answers where the catalogs go: guessing again scaffolds a second set
  const fromFile = existing ? await loadConfigFile(root) : {};
  const scaffold: InitOptions = {
    dir: options.dir ?? fromFile.dir ?? found,
    sourceLocale: options.sourceLocale ?? fromFile.sourceLocale,
    locales: options.locales ?? fromFile.locales,
  };

  const dir = join(root, scaffold.dir ?? 'locales');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  for (const locale of new Set([scaffold.sourceLocale ?? 'en', ...(scaffold.locales ?? [])])) {
    const file = join(dir, `${locale}.json`);
    const label = relativePath(root, file);
    if (existsSync(file)) {
      skipped.push(label);
    } else {
      writeFileSync(file, '{}\n');
      created.push(label);
    }
  }

  const host = detectHost(root);
  const deps = readDependencies(root);
  // the lines its README teaches, in the project's own package manager, for what is not there yet
  const lacks = (pkg: string): boolean => !deps[pkg];
  const groups = host
    ? [
        { packages: host.install.filter(lacks), dev: false },
        // a dependency of its own: pnpm links no bin for one that came with another package
        { packages: ['@verbaly/compiler'].filter(lacks), dev: true },
      ].filter(({ packages }) => packages.length > 0)
    : [];
  const installed: string[] = [];
  const next: string[] = [];
  let failed = false;
  for (const { packages, dev } of groups) {
    const command = installCommand(root, packages, dev);
    // pnpm ends in 1 over a build script nobody approved, with the packages already in
    if (!failed && input.install) {
      failed =
        !(await input.install(command)) && !packages.every((name) => isInstalled(root, name));
    }
    if (failed || !input.install) next.push(command);
    else installed.push(...packages);
  }
  const connected: string[] = [];
  if (host && failed) {
    // a config that imports what is not there would stop a project that worked
    next.push(`npx @verbaly/compiler init again, once that installs: it connects ${host.name}`);
  } else if (host) {
    const wiring = wireHost(root, host);
    created.push(...wiring.created);
    connected.push(...wiring.edited);
    next.push(...wiring.steps);
  } else next.push('run "verbaly extract" after writing your first t`…` message');
  const others = detectLibraries(root);
  if (found && others.length) {
    next.push(
      `port the ${others.join(' and ')} catalogs: npx verbaly migrate reports, --write applies`,
    );
  }
  if (host && !failed) {
    // a project that moves from another library has its texts in catalogs, and migrate comes first
    const config = { ...fromFile, ...scaffold, root };
    const step = others.length ? undefined : await wrapStep(config, host.install);
    if (step) next.push(step);
    next.push('write t`…` in your app and start your dev server: it fills the catalogs');
  }
  // one catalog is one language: the step after wiring is the second one
  const source = scaffold.sourceLocale ?? 'en';
  const catalogs = readdirSync(dir).filter((name) => name.endsWith('.json') && name[0] !== '.');
  if (!scaffold.locales?.some((locale) => locale !== source) && catalogs.length <= 1) {
    const other = source === 'es' ? 'en' : 'es';
    next.push(
      `add a language: locales: ['${source}', '${other}'] in ${configFile}, then npx verbaly extract`,
    );
  }

  const agents = tellAgents(root, relativePath(root, join(dir, `${source}.json`)));
  if (agents.blocked.length) {
    next.push(
      `${agents.blocked.join(' and ')} could not take the Verbaly section (read-only, or not saved as UTF-8): fix that and run npx verbaly init again`,
    );
  } else if (!agents.told) {
    next.push('using a coding agent? npx skills add verbaly-i18n/verbaly teaches it this cycle');
  }

  return {
    created,
    skipped,
    installed,
    connected,
    host: host?.name,
    configFile,
    next,
    renamed,
    refused,
    found,
    agents: agents.added,
  };
}
