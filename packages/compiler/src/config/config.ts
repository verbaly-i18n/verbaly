import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { RichLink, Routing, TrailingSlash } from 'verbaly';
import { relativePath } from '../util/path';
import { stripBom } from '../util/text';
import { defaultTypesPath, detectHost, type Host } from './host';
import { warnMixedVersions } from './versions';
import { warnOnce } from '../util/warn';
import type { TranslateProvider } from '../exchange/translate';

// a term maps to how it must come out: one rendering for every locale, or one per locale
export type GlossaryEntry = string | Record<string, string>;

// the extensions extract reads, shared by the default include and every pattern we suggest
export const SOURCE_EXTENSIONS = '{js,jsx,ts,tsx,mjs,mts,cjs,cts,svelte,vue,astro}';
// the files a build hands to the transform: the same list, or a rewritten text is never extracted
export const SOURCE_FILE_RE = /\.(?:[cm]?[jt]sx?|svelte|vue|astro)$/;

// what a project that says nothing reads: all of it, since an app keeps its screens anywhere
export const DEFAULT_INCLUDE = `**/*.${SOURCE_EXTENSIONS}`;
const NEVER_SOURCE = ['**/node_modules/**', '**/dist/**'];
// builds, native shells, other people's code and tests, by their name at the top of a project only
const BESIDE_THE_APP = [
  ...['_build', 'build', 'coverage', 'out', 'public', 'storybook-static', 'target', 'tmp', 'www'],
  ...['android', 'deps', 'env', 'ios', 'src-tauri', 'vendor', 'venv', 'wwwroot'],
  ...['__tests__', 'cypress', 'e2e', 'playwright', 'stories', 'test', 'tests'],
];

// what verbaly pseudo writes by default, so discovery never takes it for a real language
export const PSEUDO_LOCALE = 'en-XA';

export interface TranslateConfig {
  provider?: 'claude' | TranslateProvider;
  model?: string;
  batchSize?: number;
  concurrency?: number;
  retries?: number;
  instructions?: string;
  glossary?: Record<string, GlossaryEntry>;
}

export interface RedirectConfig {
  on?: 'root' | 'all';
  storageKey?: string | false;
}

export interface BundleConfig {
  exclude?: string[];
}

export interface RenderConfig {
  links?: Record<string, RichLink>;
  exclude?: string[];
  site?: string;
  attribute?: string;
  base?: string;
  baseUrl?: string;
  hreflang?: boolean;
  sitemap?: boolean | string;
  redirect?: boolean | RedirectConfig;
  clean?: boolean;
  inlineCatalog?: boolean;
}

// who may call a machine translation good: a person, or the agent that works for them as well
export type ReviewMode = 'person' | 'agent';

export interface VerbalyConfig {
  root?: string;
  dir?: string;
  sourceLocale?: string;
  locales?: string[];
  routing?: Routing;
  icu?: boolean;
  relative?: boolean;
  include?: string[];
  exclude?: string[];
  dts?: string | false;
  translate?: TranslateConfig;
  review?: ReviewMode;
  render?: RenderConfig;
  bundle?: BundleConfig;
  trailingSlash?: TrailingSlash;
  timeZone?: string;
}

export interface ResolvedConfig {
  root: string;
  dir: string;
  sourceLocale: string;
  locales: string[];
  // every language of the project, when a run was asked for some: its types still name them all
  allLocales?: string[];
  localesDeclared: boolean;
  routing: Routing;
  routingDeclared: boolean;
  icu: boolean | undefined;
  relative: boolean | undefined;
  include: string[];
  exclude: string[];
  // the ones of exclude nobody wrote: folders at the root the default include leaves out by name
  beside: string[];
  dts: string | false;
  translate: TranslateConfig;
  review: ReviewMode;
  render: RenderConfig;
  bundle: BundleConfig;
  host: Host | undefined;
  trailingSlash: TrailingSlash | undefined;
  // with none, a date is written in the zone of whatever machine writes it
  timeZone: string | undefined;
}

export function resolveConfig(config: VerbalyConfig = {}): ResolvedConfig {
  const root = resolve(config.root ?? process.cwd());
  const dir = resolve(root, config.dir ?? 'locales');
  const sourceLocale = config.sourceLocale ?? 'en';
  const host = detectHost(root)?.name;

  const localesDeclared = config.locales !== undefined;
  // a json or js config has no types to stop it: "es" is the list of one it means, not its letters
  const written: unknown = config.locales;
  const listed = typeof written === 'string' ? [written] : (config.locales ?? []);
  const locales = new Set<string>([sourceLocale, ...listed]);
  // a declared list is the list: discovery is for a project that never wrote one down
  if (!localesDeclared && existsSync(dir)) {
    for (const file of readdirSync(dir)) {
      if (file.endsWith('.json') && !file.startsWith('.') && file !== `${PSEUDO_LOCALE}.json`) {
        locales.add(file.slice(0, -5));
      }
    }
  }

  return {
    root,
    dir,
    sourceLocale,
    localesDeclared,
    // the mode follows the surface: render is what builds a url tree per locale, so it is the tell
    routing: config.routing ?? (config.render ? 'prefix-except-source' : 'no-prefix'),
    // a mode the project wrote is a choice, and one it left out was inferred: doctor says which
    routingDeclared: config.routing !== undefined,
    // the catalogs decide on their own; these only force it for messages that land after the build
    icu: config.icu,
    relative: config.relative,
    locales: [...locales],
    include: config.include ?? [DEFAULT_INCLUDE],
    ...excluded(config),
    // decided once here, so every writer and doctor look in the same place
    dts:
      typeof config.dts === 'string'
        ? resolve(root, config.dts)
        : config.dts === false
          ? false
          : defaultTypesPath(root, host),
    translate: config.translate ?? {},
    review: reviewMode(config.review),
    render: config.render ?? {},
    bundle: config.bundle ?? {},
    host,
    // Nuxt answers the page at /es, and a link to /es/ would be a second address of it
    trailingSlash: config.trailingSlash ?? (host === 'nuxt' ? 'never' : undefined),
    timeZone: knownZone(config.timeZone),
  };
}

// a word it does not know never lets an agent approve, and it is said instead of ignored
function reviewMode(written: unknown): ReviewMode {
  if (written !== undefined && written !== 'person' && written !== 'agent') {
    const said = JSON.stringify(written);
    warnOnce(
      `review is ${said} in your verbaly config, so a person approves: use 'agent' or 'person'`,
    );
  }
  return written === 'agent' ? 'agent' : 'person';
}

// asked of Intl, as a format is: a zone it does not know would throw in every date
function knownZone(written: string | undefined): string | undefined {
  if (written === undefined) return undefined;
  try {
    new Intl.DateTimeFormat('en', { timeZone: written });
    return written;
  } catch {
    warnOnce(
      `timeZone is ${JSON.stringify(written)} in your verbaly config, and no time zone has that name, so it is left out: use one like 'America/Lima' or 'UTC'`,
    );
    return undefined;
  }
}

const CONFIG_FILES = [
  'verbaly.config.js',
  'verbaly.config.mjs',
  'verbaly.config.ts',
  'verbaly.config.mts',
  'verbaly.config.json',
];

export function findConfigFile(root: string): string | undefined {
  return CONFIG_FILES.find((name) => existsSync(join(root, name)));
}

export async function loadConfigFile(root: string): Promise<VerbalyConfig> {
  const name = findConfigFile(root);
  if (!name) return {};
  const path = join(root, name);
  if (name.endsWith('.json')) return readJsonConfig(path);
  if (name.endsWith('ts')) return loadTsConfig(path);
  // Node caches a module by url: without the mtime, a long-lived process keeps the old config
  const url = `${pathToFileURL(path).href}?mtime=${statSync(path).mtimeMs}`;
  // a CommonJS config is cached by file name, which no query reaches: the real one, or as given
  const cache = createRequire(import.meta.url).cache;
  delete cache[realpathSync(path)];
  // the name as given is the key under --preserve-symlinks
  delete cache[resolve(path)];
  const mod = (await import(url)) as { default?: VerbalyConfig };
  return mod.default ?? {};
}

// same BOM rule as a catalog, and a parse error that names the file it came from
function readJsonConfig(path: string): VerbalyConfig {
  const content = readFileSync(path, 'utf8');
  const body = stripBom(content);
  try {
    return JSON.parse(body) as VerbalyConfig;
  } catch (error) {
    throw new Error(`[verbaly] ${path} is not valid JSON: ${(error as Error).message}`, {
      cause: error,
    });
  }
}

// jiti reads TypeScript and extensionless imports like a bundler, and installs no build script
async function loadTsConfig(path: string): Promise<VerbalyConfig> {
  const { createJiti } = await import('jiti');
  // no caches: nothing is written to disk, and a dev server reads an edited config and its imports
  const jiti = createJiti(import.meta.url, {
    fsCache: false,
    moduleCache: false,
    interopDefault: false,
  });
  const mod = await jiti.import<VerbalyConfig & { default?: VerbalyConfig; __esModule?: true }>(
    path,
  );
  // an ES module without a default export holds no config; module.exports is the config itself
  return mod.__esModule ? (mod.default ?? {}) : mod;
}

export function isModuleNotFound(error: unknown, name: string): boolean {
  return (
    error instanceof Error &&
    (error as { code?: string }).code === 'ERR_MODULE_NOT_FOUND' &&
    error.message.includes(name)
  );
}

// a name picks among the project's languages: a typo is never a language with nothing to do
export function strangerLocales(
  cfg: ResolvedConfig,
  said: string,
  named: string[],
): string | undefined {
  const unknown = named.filter((locale) => !cfg.locales.includes(locale));
  if (unknown.length === 0) return undefined;
  const dir = relativePath(cfg.root, cfg.dir);
  const start = cfg.localesDeclared
    ? `add ${unknown.join(', ')} to locales in your verbaly config`
    : // an empty file would do: the line says what a catalog with no messages holds
      `create ${unknown.map((locale) => `${dir}/${locale}.json`).join(', ')} holding {}`;
  const names = unknown.map((locale) => `"${locale}"`).join(', ');
  return `[verbaly] ${said} names ${names}, and this project has ${cfg.locales.join(', ')}\n    fix: check the spelling, or ${start} to start a new language`;
}

// the language a translation goes into: one of the project's, never the one it is written in
export function oneTarget(cfg: ResolvedConfig, locale: string): void {
  const typo = strangerLocales(cfg, 'locale', [locale]);
  if (typo) throw new Error(typo);
  if (locale === cfg.sourceLocale) {
    throw new Error(
      `[verbaly] "${locale}" is not a language this project translates into (${targetLocales(cfg).join(', ') || 'none yet'})`,
    );
  }
}

// non-source locales a command may write to; the ones a caller names have to be the project's
export function targetLocales(cfg: ResolvedConfig, override?: string[]): string[] {
  const typo = override && strangerLocales(cfg, 'locales', override);
  if (typo) throw new Error(typo);
  return (override ?? cfg.locales).filter((locale) => locale !== cfg.sourceLocale);
}

// file config + inline overrides
export async function loadConfig(
  root: string,
  overrides: VerbalyConfig = {},
  from: { plugin?: boolean } = {},
): Promise<ResolvedConfig> {
  const fileConfig = await loadConfigFile(root);
  const cfg = resolveConfig({ ...fileConfig, ...definedOnly(overrides), root });
  if (from.plugin) {
    warnMixedVersions(root);
    warnPluginOnly(root, fileConfig, overrides);
    return cfg;
  }
  if (!overrides.locales) return cfg;
  if (overrides.locales.length === 0) throw new Error(NO_LANGUAGE);
  const rest = definedOnly({ ...overrides, locales: undefined });
  const whole = resolveConfig({ ...fileConfig, ...rest, root });
  return { ...cfg, allLocales: [...new Set([...whole.locales, ...cfg.locales])] };
}

// an empty variable in a script: read as no languages, check would pass with none looked at
export const NO_LANGUAGE =
  '[verbaly] --locales names no language\n    fix: write them with commas, like --locales es,pt, or leave the flag out for all of them';

// what verbaly check and extract read: set only in a plugin, the build and the CLI disagree
const READ_BY_CLI = ['sourceLocale', 'locales', 'dir', 'include', 'exclude'] as const;

// per project root, the options only the plugin sets: what the build report points check at
const pluginOnly = new Map<string, string>();

// the folder each pattern starts in: '{stories,public}/**' names two
export function topFolders(patterns: readonly string[]): string[] {
  return patterns.flatMap((pattern) =>
    pattern
      .replace(/^[.][/]/, '')
      .split('/')[0]!
      .split(/[{},]/),
  );
}

// the default pattern brings its own exclusions, and a folder include names beside it is read
function excluded({ include = [DEFAULT_INCLUDE], exclude }: VerbalyConfig): {
  exclude: string[];
  beside: string[];
} {
  if (!include.includes(DEFAULT_INCLUDE)) return { exclude: exclude ?? NEVER_SOURCE, beside: [] };
  const named = new Set(topFolders(include));
  const beside = BESIDE_THE_APP.filter((name) => !named.has(name))
    .map((name) => `${name}/**`)
    .filter((pattern) => !exclude?.includes(pattern));
  const own = exclude ?? [];
  return { exclude: [...NEVER_SOURCE, '**/*.min.{js,mjs,cjs}', ...beside, ...own], beside };
}

// '' when the build and verbaly check read the same options, else the names that differ
export function pluginOnlyOptions(root: string): string {
  return pluginOnly.get(root) ?? '';
}

function warnPluginOnly(root: string, file: VerbalyConfig, overrides: VerbalyConfig): void {
  // resolved on both sides: a default or a path written another way is what the CLI reads too
  const cli = resolveConfig({ ...file, root });
  const build = resolveConfig({ ...file, ...definedOnly(overrides), root });
  const keys = READ_BY_CLI.filter(
    (key) =>
      overrides[key] !== undefined && JSON.stringify(cli[key]) !== JSON.stringify(build[key]),
  );
  if (overrides.timeZone !== undefined && cli.timeZone !== build.timeZone) {
    warnOnce(
      'timeZone is set in the plugin options, which `verbaly render` and `verbaly doctor` never read: ' +
        'move it to verbaly.config so every page is written in the same zone',
      `plugin-zone:${root}`,
    );
  }
  if (keys.length === 0) {
    pluginOnly.delete(cli.root);
    return;
  }
  const names = keys.length > 1 ? `${keys.slice(0, -1).join(', ')} and ${keys.at(-1)}` : keys[0]!;
  pluginOnly.set(cli.root, names);
  const [verb, pronoun] = keys.length > 1 ? ['are', 'them'] : ['is', 'it'];
  warnOnce(
    `${names} ${verb} set in the plugin options, which \`verbaly check\` and \`verbaly extract\` ` +
      `never read: move ${pronoun} to verbaly.config so the command line checks what the build ships`,
    `plugin-only:${root}`,
  );
}

function definedOnly(config: VerbalyConfig): VerbalyConfig {
  return Object.fromEntries(
    Object.entries(config).filter(([, value]) => value !== undefined),
  ) as VerbalyConfig;
}
