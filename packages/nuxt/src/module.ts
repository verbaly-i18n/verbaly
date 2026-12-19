import {
  extractProject,
  loadCatalogs,
  loadConfig,
  shippedCatalogs,
  writeDts,
} from '@verbaly/compiler';
import verbalyVite, { type ViteVerbalyOptions } from '@verbaly/vite';
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addLanguagePaths, addLanguageRules, LANGUAGE_NAMES, type NuxtPageLike } from './pages';

export type { ViteVerbalyOptions } from '@verbaly/vite';

export interface VerbalyNuxtOptions extends ViteVerbalyOptions {
  cookie?: string | false;
  fallback?: string;
}

// structural subset of Nuxt: no runtime or type dependency on nuxt/@nuxt/kit
interface ViteConfigLike {
  plugins?: unknown[];
}
interface PrepareTypesLike {
  references: Array<{ path: string } | { types: string }>;
}
interface ImportLike {
  name: string;
  as?: string;
  from: string;
}
interface ComponentLike {
  pascalName: string;
  kebabName: string;
  export: string;
  filePath: string;
  shortPath: string;
  chunkName: string;
  prefetch: boolean;
  preload: boolean;
  mode?: 'client' | 'server' | 'all';
}
export interface NuxtLike {
  options: {
    rootDir: string;
    srcDir: string;
    dir: { pages: string };
    routeRules?: Record<string, object>;
    buildDir: string;
    plugins: unknown[];
    build: { transpile: unknown[] };
    runtimeConfig: { public: Record<string, unknown> };
    verbaly?: VerbalyNuxtOptions;
  };
  hook(name: 'vite:extendConfig', fn: (config: ViteConfigLike) => void): void;
  hook(name: 'prepare:types', fn: (options: PrepareTypesLike) => Promise<void>): void;
  hook(name: 'modules:done', fn: () => Promise<void>): void;
  hook(name: 'pages:resolved', fn: (pages: NuxtPageLike[]) => Promise<void>): void;
  hook(name: 'imports:extend', fn: (imports: ImportLike[]) => void): void;
  hook(name: 'components:extend', fn: (components: ComponentLike[]) => void): void;
}

const runtimeDir = join(dirname(fileURLToPath(import.meta.url)), 'runtime');

// Nuxt writes this path into the code it generates, where a backslash of Windows is an escape
const APP_FILE = join(runtimeDir, 'app').replaceAll('\\', '/');

// what a component writes with no import, as it does with Nuxt's own composables
const AUTO_IMPORTS: ImportLike[] = [
  ...['useT', 'useLocale', 'useVerbaly'].map((name) => ({ name, from: '@verbaly/vue' })),
  ...['localePath', 'switchLocale'].map((name) => ({ name, from: APP_FILE })),
];
const TRANS: ComponentLike = {
  pascalName: 'Trans',
  kebabName: 'trans',
  export: 'Trans',
  filePath: '@verbaly/vue',
  shortPath: '@verbaly/vue',
  chunkName: 'components/trans',
  prefetch: false,
  preload: false,
  mode: 'all',
};

// pages/[[locale]]/: the app routes its languages itself, and its rules name them already
function routesLanguages({ srcDir, dir }: NuxtLike['options']): boolean {
  try {
    return readdirSync(join(srcDir, dir.pages)).some((entry) =>
      LANGUAGE_NAMES.has(/^\[{1,2}(\w+)\]{1,2}/.exec(entry)?.[1] ?? ''),
    );
  } catch {
    return false; // no pages folder
  }
}

// plain-function Nuxt module: configKey `verbaly`, inline options win
function verbalyModule(inlineOptions: VerbalyNuxtOptions | undefined, nuxt: NuxtLike): void {
  const { cookie, fallback, ...vite } = { ...nuxt.options.verbaly, ...inlineOptions };

  // negotiation options ride runtimeConfig to the runtime plugin
  nuxt.options.runtimeConfig.public.verbaly = {
    ...(cookie !== undefined && { cookie }),
    ...(fallback !== undefined && { fallback }),
  };

  // types go to Nuxt's own slot (.nuxt/), set before the hooks fire so dev keeps it fresh
  vite.dts ??= join(nuxt.options.buildDir, 'verbaly.d.ts');

  // fresh plugin per Vite build (client and server must not share state), root pinned to rootDir
  nuxt.hook('vite:extendConfig', (config) => {
    (config.plugins ??= []).push(verbalyVite({ root: nuxt.options.rootDir, ...vite }));
  });

  // the file must exist when the reference lands in .nuxt/nuxt.d.ts or TS reports it missing
  nuxt.hook('prepare:types', async ({ references }) => {
    const cfg = await loadConfig(nuxt.options.rootDir, vite, { plugin: true });
    if (cfg.dts === false) return;
    // nuxi prepare and nuxi typecheck stop here, so the code's keys have to be in already
    const shipped = shippedCatalogs(cfg, loadCatalogs(cfg), await extractProject(cfg));
    writeDts(cfg, shipped[cfg.sourceLocale] ?? {});
    references.push({ path: cfg.dts });
  });

  // the languages an address starts with
  const prefixes = async (): Promise<string[]> => {
    const cfg = await loadConfig(nuxt.options.rootDir, vite, { plugin: true });
    if (cfg.routing === 'no-prefix') return [];
    const bare = cfg.routing === 'prefix-except-source' ? cfg.sourceLocale : undefined;
    return cfg.locales.filter((locale) => locale !== bare);
  };

  // after definePageMeta is read: a page's own path and alias get their languages too
  nuxt.hook('pages:resolved', async (pages) => addLanguagePaths(pages, await prefixes()));

  // before Nitro reads them, once every module has written its own
  nuxt.hook('modules:done', async () => {
    const { routeRules } = nuxt.options;
    if (routeRules && !routesLanguages(nuxt.options))
      addLanguageRules(routeRules, await prefixes());
  });

  // a name the app already gives to something of its own stays the app's
  nuxt.hook('imports:extend', (imports) => {
    const taken = new Set(imports.map((entry) => entry.as ?? entry.name));
    imports.push(...AUTO_IMPORTS.filter(({ name }) => !taken.has(name)));
  });
  nuxt.hook('components:extend', (components) => {
    if (!components.some(({ pascalName }) => pascalName === TRANS.pascalName))
      components.push({ ...TRANS });
  });

  nuxt.options.build.transpile.push(runtimeDir);
  // prepend: the instance must exist before app plugins and components run
  nuxt.options.plugins.unshift(join(runtimeDir, 'plugin.js'));
}

verbalyModule.meta = { name: '@verbaly/nuxt', configKey: 'verbaly' };

// getOptions is the anchor Nuxt's config typing infers from: the call signature alone degrades it
verbalyModule.getOptions = async (
  inlineOptions?: Partial<VerbalyNuxtOptions>,
  nuxt?: NuxtLike,
): Promise<VerbalyNuxtOptions> => ({ ...nuxt?.options.verbaly, ...inlineOptions });

export default verbalyModule;
