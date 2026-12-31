import { realpathSync } from 'node:fs';
import picomatch from 'picomatch';
import { auditBundle, clientCatalogs, formatBundleIssue } from './bundle';
import {
  emptyCatalog,
  formatGroups,
  loadCatalogs,
  needsIcu,
  needsRelative,
  own,
  type Catalog,
  type Catalogs,
} from '../catalog/catalog';
import { check, gatePasses, warningCount, type CheckResult } from '../gate/check';
import { checkNextSteps, formatBuildReport, formatCheckResult } from '../gate/report';
import { filesByLanguage, languageFile } from './announce';
import {
  generateFormatsModule,
  generateLocaleModule,
  generateRuntimeModule,
  writeDts,
  type RuntimeModuleOptions,
} from './codegen';
import {
  pluginOnlyOptions,
  SOURCE_FILE_RE,
  type ResolvedConfig,
  type VerbalyConfig,
} from '../config/config';
import { scannedAnalysis } from '../scan/extract';
import { FORMATS_IMPORT, LOCALE_IMPORT, VIRTUAL_ID, isAppModule } from '../util/ids';
import { cliReachable } from '../config/host';
import type { MessageRegistry } from '../scan/registry';
import { analyzeFile } from '../scan/sfc';
import { readState, type Fingerprints } from '../catalog/lock';
import { counted } from '../util/text';
import { transformCode, type TransformResult } from '../scan/transform';
import { warnOnce, warnParseError } from '../util/warn';
import { relativePath } from '../util/path';

export interface PluginOptions extends VerbalyConfig {
  // true stops the build on whatever fails check; by default the build reports and goes on
  failOnMissing?: boolean;
  // false: dev applies the code's texts in memory, as a build does, and verbaly extract writes them
  liveExtraction?: boolean;
}

export const RESOLVED_VIRTUAL_ID = '\0' + VIRTUAL_ID;
const FORMATS_MODULE = `${RESOLVED_VIRTUAL_ID}/formats`;
export const LOCALE_MODULE_PREFIX = `${RESOLVED_VIRTUAL_ID}/locale/`;

export function resolveVirtualId(id: string): string | undefined {
  // one resolved id for both names, so verbaly/app and virtual:verbaly share one instance
  if (isAppModule(id)) return RESOLVED_VIRTUAL_ID;
  if (id === FORMATS_IMPORT) return FORMATS_MODULE;
  if (id.startsWith(LOCALE_IMPORT)) return LOCALE_MODULE_PREFIX + id.slice(LOCALE_IMPORT.length);
  if (id.startsWith(`${VIRTUAL_ID}/`)) return '\0' + id;
  return undefined;
}

export interface ClientModules {
  // the module every import of verbaly/app gets
  runtime(): string;
  // one language's messages, as the browser receives them
  locale(locale: string): string;
  // the same without what only a server says, for the page it writes; nothing where that is none
  page(locale: string): string | undefined;
  // every format, for a page that meets one no message used when it was built
  formats(): string;
  // the file a language gets in a browser build; nothing where the bundler names it by itself
  file(locale: string): string | undefined;
  // what each language holds, for a dev server that sends a page only what changed
  messages: Catalogs;
}

export interface ClientOptions extends Pick<
  RuntimeModuleOptions,
  'localeImport' | 'formatsImport' | 'extraExports' | 'target' | 'hot'
> {
  // the scan of a build that writes each text into its call: those leave the source catalog
  registry?: MessageRegistry;
  // a build of the browser's half too, so the server can name its files: a dev server has none
  named?: boolean;
}

// what the browser receives, decided in one place for a virtual module and for files on disk
export function clientModules(
  cfg: ResolvedConfig,
  catalogs: Catalogs,
  { registry, named, ...options }: ClientOptions = {},
): ClientModules {
  // filtered before the detectors run: a group that leaves the bundle takes its parsers with it
  const client = clientCatalogs(cfg, catalogs);
  const inline = cfg.render.inlineCatalog === true;
  let said: Set<string> | undefined;
  // a request names the locale, and a name every object inherits is no catalog
  const localeModule = (locale: string): string => generateLocaleModule(own(client, locale) ?? {});
  const file = (locale: string): string | undefined =>
    languageFile(cfg, locale, () => localeModule(locale));
  return {
    runtime: () =>
      generateRuntimeModule(cfg, {
        ...options,
        icu: cfg.icu ?? needsIcu(client),
        relative: cfg.relative ?? needsRelative(client),
        // every catalog: a slice brings the texts of a group the bundle left out
        formats: options.target === 'browser' ? formatGroups(catalogs) : undefined,
        inlineCatalog: inline,
        uncarried: registry && !inline ? uncarried(cfg, client, registry) : undefined,
        files: named && options.target === 'server' ? filesByLanguage(cfg, file) : undefined,
      }),
    locale: localeModule,
    page: (locale) => {
      const all = own(client, locale) ?? {};
      const spoken = (said ??= registry?.serverOnly() ?? new Set());
      const left = without(all, spoken);
      return left && generateLocaleModule(left);
    },
    formats: generateFormatsModule,
    file,
    messages: client,
  };
}

// the source texts no call carries, or nothing where every one of them has to ship as before
function uncarried(
  cfg: ResolvedConfig,
  client: Catalogs,
  registry: MessageRegistry,
): Catalog | undefined {
  return without(own(client, cfg.sourceLocale) ?? {}, registry.carried());
}

// the catalog with those keys out of it, or nothing where it has none of them
function without(catalog: Catalog, keys: ReadonlySet<string>): Catalog | undefined {
  const left = emptyCatalog();
  for (const [key, message] of Object.entries(catalog)) if (!keys.has(key)) left[key] = message;
  return Object.keys(left).length < Object.keys(catalog).length ? left : undefined;
}

export function loadVirtualModule(
  id: string,
  cfg: ResolvedConfig,
  catalogs: Catalogs,
  options: Pick<ClientOptions, 'target' | 'hot' | 'registry' | 'named'> = {},
): string | undefined {
  if (id === RESOLVED_VIRTUAL_ID) return clientModules(cfg, catalogs, options).runtime();
  if (id === FORMATS_MODULE) return generateFormatsModule();
  if (id.startsWith(LOCALE_MODULE_PREFIX)) {
    return clientModules(cfg, catalogs).locale(id.slice(LOCALE_MODULE_PREFIX.length));
  }
  return undefined;
}

// Nuxt asks for page.vue?macro=true too, and the Vue plugin keeps one copy of both: the last one
const WHOLE_COMPONENT_RE = /\.vue\?(?!(?:.*&)?(?:vue|raw|url)(?:[=&]|$))/;
// the file behind an id a bundler hands over, for a whole component asked for with a query
function fileOf(id: string): string {
  return WHOLE_COMPONENT_RE.test(id) ? id.slice(0, id.indexOf('?')) : id;
}

export function isTransformTarget(id: string): boolean {
  return SOURCE_FILE_RE.test(fileOf(id)) && !id.includes('node_modules') && !id.startsWith('\0');
}

// a root that does not exist yet is its own real path
function realRoot(root: string): string {
  try {
    return realpathSync(root);
  } catch {
    return root;
  }
}

export function createSourceFilter(cfg: ResolvedConfig): (id: string) => boolean {
  if (cfg.include.length === 0) return () => false;
  const matches = picomatch(cfg.include, { ignore: cfg.exclude });
  // a bundler names a module by its real path, and the root may be reached through a link
  const roots = [...new Set([cfg.root, realRoot(cfg.root)])];
  return (id) =>
    roots.some((root) => {
      const rel = relativePath(root, fileOf(id));
      return !rel.startsWith('..') && matches(rel);
    });
}

// analyze, register, rewrite and load verbaly/app for adapters; a build's scan skips a reparse
export function transformSource(
  code: string,
  id: string,
  registry: MessageRegistry,
  scan?: MessageRegistry,
  // carry: the module this code meets left out the texts its calls carry (clientModules' registry)
  options: { carry?: boolean } = {},
): { messages: Catalog; result: TransformResult | null } {
  const file = fileOf(id);
  const analysis = (scan && scannedAnalysis(scan, file, code)) ?? analyzeFile(code, file);
  registry.update(file, analysis);
  if (analysis.parseError) warnParseError(file, analysis.parseError);
  // key → text for live extraction; first wins, mirroring the registry's collision rule
  const messages = emptyCatalog();
  for (const msg of analysis.tagged) messages[msg.key] ??= msg.message;
  const result = transformCode(code, file, analysis, { appImport: true, ...options });
  return { messages, result };
}

// a build writes the types of the text it ships, as next build does, so a clone typechecks after it
export function writeBuildTypes(cfg: ResolvedConfig, catalogs: Catalogs): void {
  try {
    writeDts(cfg, catalogs[cfg.sourceLocale] ?? {});
  } catch (error) {
    // only the disk is forgiven: a bug in the types themselves must still surface
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (typeof code !== 'string') throw error;
    // types never stop a build: a read-only checkout still ships, and typegen writes them later
    const file = cfg.dts === false ? '' : relativePath(cfg.root, cfg.dts);
    warnOnce(
      `could not write the types to ${file} (${code}): run \`npx verbaly typegen\` where the project can be written`,
      `types:${cfg.root}`,
    );
  }
}

// a text never stops a build unless the project asks: check in CI is the strict gate
export function runBuildGate(
  cfg: ResolvedConfig,
  registry: MessageRegistry,
  failOnMissing?: boolean,
): void {
  const catalogs = loadCatalogs(cfg);
  // warns, never blocks: an excluded group that a page needs is a mistake the build cannot prove
  for (const issue of auditBundle(cfg, catalogs, registry)) {
    warnOnce(`${formatBundleIssue(issue)}\n  fix: ${issue.fix}`, `bundle:${issue.prefix}`);
  }
  const found = check(cfg, catalogs, registry, buildFingerprints(cfg));
  if (failOnMissing === true && !gatePasses(found)) {
    throw new Error(
      `[verbaly] build blocked\n${formatCheckResult(found, cfg.root)}\n${checkNextSteps(found, cliReachable(cfg.root))}`,
    );
  }
  reportGate(cfg, found);
  // a warning never stops a build, so the build says they exist in one line and check reads them
  const warnings = warningCount(found);
  if (warnings > 0) {
    const once = onceMoved(cfg.root);
    const read = once
      ? `\`npx verbaly check\` reads them${once}`
      : 'run `npx verbaly check` to read them';
    warnOnce(
      `check has ${counted(warnings, 'warning')}, and the build still passes: ${read}`,
      'gate:warnings',
    );
  }
}

// check reads verbaly.config alone: while the plugin sets more, pointing at it would lead nowhere
function onceMoved(root: string): string {
  const moved = pluginOnlyOptions(root);
  if (!moved) return '';
  return ` once ${moved} ${moved.includes(' and ') ? 'move' : 'moves'} to verbaly.config`;
}

// per project, what the last report said: a watch rebuilds, and client and server builds share it
const reported = new Map<string, Set<string>>();

// each failure once while it lasts, and again only after it went away and came back
function reportGate(cfg: ResolvedConfig, found: CheckResult): void {
  const before = reported.get(cfg.root) ?? new Set<string>();
  const now = new Set<string>();
  const fresh = <T>(entries: T[], id: (entry: T) => string): T[] =>
    entries.filter((entry) => {
      const key = id(entry);
      now.add(key);
      return !before.has(key);
    });
  // every list gatePasses reads: one more that fails does not compile here without its id
  const report: Parameters<typeof gatePasses>[0] = {
    broken: fresh(
      found.broken.filter((entry) => entry.severity === 'error'),
      (entry) => `broken:${entry.locale}:${entry.key}:${entry.issue}`,
    ),
    missing: fresh(found.missing, (entry) => `missing:${entry.locale}:${entry.key}`),
    unknown: fresh(found.unknown, (entry) => `unknown:${entry.key}`),
    collisions: fresh(found.collisions, (entry) => `collision:${entry.key}`),
  };
  reported.set(cfg.root, now);
  const lines = formatBuildReport(report, cfg.sourceLocale, cfg.root);
  if (lines.length === 0) return;
  const steps = checkNextSteps({ ...found, ...report }, cliReachable(cfg.root));
  const block = [
    ...lines.map((line) => (line.startsWith('  ') ? line : `[verbaly] ${line}`)),
    '[verbaly] to fix them:',
    ...steps.split('\n').map((step) => `  ${step}`),
    `[verbaly] \`npx verbaly check\` lists every one${onceMoved(cfg.root)}, and in your CI it stops a release on them`,
  ];
  console.warn(block.join('\n'));
}

// the state only feeds a warning, so a lock nobody can parse must not be what stops a build
function buildFingerprints(cfg: ResolvedConfig): Fingerprints {
  const { state, problem } = readState(cfg);
  if (problem) warnOnce(`${problem}, so outdated translations are not reported`, 'gate:state');
  return state.fingerprints;
}
