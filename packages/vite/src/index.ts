import {
  APP_ID,
  HOT_MESSAGES,
  LOCALE_IMPORT,
  LOCALE_MODULE_PREFIX,
  MessageRegistry,
  RESOLVED_VIRTUAL_ID,
  createDevReporter,
  createSourceFilter,
  extractProject,
  formatCliError,
  reportOutsideInclude,
  clientModules,
  isTransformTarget,
  loadCatalogs,
  loadConfig,
  loadVirtualModule,
  resolveVirtualId,
  runBuildGate,
  shippedCatalogs,
  SOURCE_FILE_RE,
  announceLanguages,
  syncCatalogs,
  syncProject,
  transformSource,
  writeBuildTypes,
  writeDts,
  type Catalogs,
  type ClientModules,
  type DevReporter,
  type PluginOptions,
  type ResolvedConfig,
  type SyncProjectResult,
} from '@verbaly/compiler';
import { readFileSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';
import type { Plugin, ResolvedConfig as ViteConfig, Rolldown, ViteDevServer } from 'vite';

function safeRead(file: string): string | undefined {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

type Catalog = Catalogs[string];
// no prototype: a key named constructor is a message, and a missing one is undefined
const table = <T>(from?: Record<string, T>): Record<string, T> =>
  Object.assign(Object.create(null) as Record<string, T>, from);

export type { VerbalyConfig } from '@verbaly/compiler';
export type ViteVerbalyOptions = PluginOptions;

// what the generated module imports: each language, and the formats no message used
const APP_PARTS = LOCALE_IMPORT.slice(0, LOCALE_IMPORT.indexOf('locale/'));
// built from the constant, so the NUL that marks a resolved virtual id never sits in the source
const VIRTUAL_ID_FILTER = new RegExp(
  `^(?:${RESOLVED_VIRTUAL_ID.slice(1)}(?:/|$)|${APP_ID}$|${APP_PARTS})`,
);
const RESOLVED_ID_FILTER = new RegExp(`^${RESOLVED_VIRTUAL_ID}(?:/|$)`);
const ANY_RESOLVED_ID = new RegExp(`^${RESOLVED_VIRTUAL_ID.charAt(0)}`);

// what the page loads at once: a language counts only where verbaly/app is in there
function loadsApp(entry: Rolldown.OutputChunk, bundle: Rolldown.OutputBundle): boolean {
  const seen = new Set([entry.fileName]);
  for (const name of seen) {
    const chunk = bundle[name];
    if (chunk?.type !== 'chunk') continue;
    if (chunk.moduleIds.includes(RESOLVED_VIRTUAL_ID)) return true;
    for (const next of chunk.imports) seen.add(next);
  }
  return false;
}

export default function verbaly(options: ViteVerbalyOptions = {}): Plugin {
  let cfg: ResolvedConfig;
  let catalogs: Catalogs;
  // the source catalog as the disk has it: what the code adds to it is still to be written
  let saved: Catalog = table();
  // what the open pages hold, so a change sends them the difference
  let shown: { runtime: string; messages: Catalogs };
  let isBuild = false;
  let vite: ViteConfig;
  let server: ViteDevServer | undefined;
  let writeTimer: ReturnType<typeof setTimeout> | undefined;
  let included: (id: string) => boolean;
  let reporter: DevReporter | undefined;
  // a build's scan: each file it read unchanged reaches transform already parsed
  let scan: MessageRegistry | undefined;
  // one write-back at a time: a save and a catalog edit landing together must not interleave
  let writing: Promise<void> = Promise.resolve();
  let registry = new MessageRegistry();
  const selfWrites = new Map<string, string>();

  function invalidateVirtual(): void {
    if (!server) return;
    const ids = [
      RESOLVED_VIRTUAL_ID,
      ...cfg.locales.map((locale) => LOCALE_MODULE_PREFIX + locale),
    ];
    for (const id of ids) {
      const mod = server.moduleGraph.getModuleById(id);
      if (mod) server.moduleGraph.invalidateModule(mod);
    }
  }

  // the code's texts, in the catalogs the server answers with: true when one is news to them
  function take(messages: Catalog): boolean {
    const source = (catalogs[cfg.sourceLocale] ??= table());
    let unsaved = false;
    let added = false;
    for (const [key, message] of Object.entries(messages)) {
      if (saved[key] !== message) unsaved = true;
      if (source[key] === message) continue;
      source[key] = message;
      added = true;
    }
    if (added) invalidateVirtual();
    if (unsaved) scheduleFlush();
    return added;
  }

  function snapshot(): typeof shown {
    const modules = clientModules(cfg, catalogs, { hot: true });
    const messages: Catalogs = table();
    for (const locale of cfg.locales) messages[locale] = table(modules.messages[locale]);
    return { runtime: modules.runtime(), messages };
  }

  // the open pages take what changed and repaint; repaint says no update of theirs comes behind it
  function push(repaint: boolean): void {
    const before = shown;
    shown = snapshot();
    // a new language or the first ICU message changes the module, and Astro's text is in its html
    if (shown.runtime !== before.runtime) return reload();
    const changed: Catalogs = table();
    for (const locale of cfg.locales) {
      const [was, now] = [before.messages[locale] ?? table(), shown.messages[locale]!];
      for (const key of new Set([...Object.keys(was), ...Object.keys(now)])) {
        // a text the code dropped hurts no page, and a translation that goes leaves the fallback
        if (now[key] === undefined && locale === cfg.sourceLocale) continue;
        const text = now[key] ?? '';
        if (text !== (was[key] ?? '')) (changed[locale] ??= table())[key] = text;
      }
    }
    if (Object.keys(changed).length === 0) return;
    if (repaint && cfg.host === 'astro') return reload();
    server?.ws.send(HOT_MESSAGES, { messages: changed, repaint });
  }

  function reload(): void {
    server?.ws.send({ type: 'full-reload' });
  }

  // cfg.dts is the merged option: @verbaly/astro fills its override before Vite resolves config
  function flushDts(): void {
    writeDts(cfg, catalogs[cfg.sourceLocale] ?? {});
  }

  // what the dev server says, through the same reporter and wording as next dev
  function report(result: SyncProjectResult, catalogEdit: boolean): void {
    reporter ??= createDevReporter(cfg.root);
    // a change to the catalog that the code undid was a person's edit; one to the code is not
    reporter.sync(cfg, result, () => (catalogEdit ? true : undefined));
  }

  // every write in dev starts from the disk, and re-reads the files behind each text that changes
  async function writeBack(catalogEdit: boolean): Promise<void> {
    if (catalogEdit) cfg = await loadConfig(cfg.root, options, { plugin: true });
    const result = await syncProject(cfg, {
      registry,
      catalogs: loadCatalogs(cfg),
      confirm: true,
      write: 'changed',
      dryRun: options.liveExtraction === false,
    });
    catalogs = result.catalogs;
    saved = table(catalogs[cfg.sourceLocale]);
    // a dry run writes no types, and a key a catalog edit added still has to type-check
    if (options.liveExtraction === false) flushDts();
    for (const [locale, serialized] of Object.entries(result.written)) {
      selfWrites.set(locale, serialized);
    }
    report(result, catalogEdit);
    invalidateVirtual();
    push(true);
  }

  function queueWriteBack(catalogEdit: boolean): void {
    // a catalog saved half-typed is broken JSON for a moment, and that must never end the server
    writing = writing
      .then(() => writeBack(catalogEdit))
      .catch((error: unknown) => console.warn(formatCliError(error)));
  }

  function scheduleFlush(): void {
    clearTimeout(writeTimer);
    writeTimer = setTimeout(() => queueWriteBack(false), 50);
  }

  return {
    name: 'verbaly',
    enforce: 'pre',

    async configResolved(viteConfig) {
      vite = viteConfig;
      isBuild = viteConfig.command === 'build';
      cfg = await loadConfig(options.root ?? viteConfig.root, options, { plugin: true });
      catalogs = loadCatalogs(cfg);
      included = createSourceFilter(cfg);
      // svelte-check and Vitest stop here, and a write-back needs the files nobody has opened
      if (!isBuild) {
        registry = await extractProject(cfg);
        saved = table(catalogs[cfg.sourceLocale]);
        catalogs = shippedCatalogs(cfg, catalogs, registry);
        shown = snapshot();
        writeBuildTypes(cfg, catalogs);
      }
    },

    configureServer(devServer) {
      server = devServer;
      devServer.watcher.add(cfg.dir);
      const onCatalogFile = (file: string): void => {
        // the folder itself: locales-old/ starts alike, and no catalog lives in a subfolder
        if (resolve(dirname(file)) !== resolve(cfg.dir) || !file.endsWith('.json')) return;
        const locale = file.split(/[\\/]/).pop()!.slice(0, -5);
        // a dotfile there is an older state file: it changes no message, so no tab has to reload
        if (locale.startsWith('.')) return;
        const expected = selfWrites.get(locale);
        if (expected !== undefined) {
          selfWrites.delete(locale);
          // content compare: a stale entry must not swallow an external edit
          if (safeRead(file) === expected) return;
        }
        queueWriteBack(true);
      };
      const onSourceFile = (file: string): void => void reportOutsideInclude(cfg, file);
      for (const event of ['change', 'add']) {
        devServer.watcher.on(event, onCatalogFile);
        devServer.watcher.on(event, onSourceFile);
      }
      devServer.watcher.on('unlink', (file) => {
        if (isTransformTarget(file) && included(file)) {
          registry.remove(file);
          scheduleFlush();
        }
      });
    },

    // the code's text ships, as in dev: the whole scan runs before any module is emitted
    async buildStart() {
      // dev and build alike: a file outside include writes a t`…` that no build translates
      await reportOutsideInclude(cfg);
      if (!isBuild) return;
      scan = await extractProject(cfg, { keepSource: true });
      syncCatalogs(cfg, catalogs, scan);
      writeBuildTypes(cfg, catalogs);
    },

    // filtered: without them Vite 8 hands every module to JS, which tripled a real app's build
    resolveId: {
      filter: { id: VIRTUAL_ID_FILTER },
      handler(id) {
        return resolveVirtualId(id);
      },
    },

    load: {
      filter: { id: RESOLVED_ID_FILTER },
      handler(id, options) {
        const target = options?.ssr ? 'server' : isBuild ? 'browser' : undefined;
        return loadVirtualModule(id, cfg, catalogs, {
          target,
          hot: !target,
          registry: target === 'browser' ? scan : undefined,
          named: isBuild,
        });
      },
    },

    transform: {
      filter: {
        id: { include: [SOURCE_FILE_RE, /\.vue\?/], exclude: [/node_modules/, ANY_RESOLVED_ID] },
      },
      handler(code, id, options) {
        if (!isTransformTarget(id) || !included(id)) return undefined;
        // a page takes its texts with the code that shows them; a slice already brings them all
        const carry = isBuild && !options?.ssr && !cfg.render.inlineCatalog;
        const { messages, result } = transformSource(code, id, registry, scan, { carry });

        if (!isBuild) take(messages);
        return result ?? undefined;
      },
    },

    // the server's build names these files too, and it never meets the browser's: see languageFile
    outputOptions(output) {
      if (!isBuild || this.environment?.config.consumer === 'server') return undefined;
      // nothing to name: the bundler's own names stay as they were
      if (!cfg.locales.some(clientModules(cfg, catalogs).file)) return undefined;
      const before = output.chunkFileNames;
      // read when a chunk gets its name: by then the catalogs hold the code's texts
      let named: ClientModules | undefined;
      return {
        ...output,
        chunkFileNames(chunk) {
          const name = typeof before === 'function' ? before(chunk) : before;
          const id = chunk.facadeModuleId;
          const file = id?.startsWith(LOCALE_MODULE_PREFIX)
            ? (named ??= clientModules(cfg, catalogs)).file(id.slice(LOCALE_MODULE_PREFIX.length))
            : undefined;
          return file && name ? name.slice(0, name.lastIndexOf('/') + 1) + file : name!;
        },
      };
    },

    // an app with no server: its index.html asks for the visitor's language along with the script
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle, chunk, path }) {
        const { base, build, experimental } = vite;
        // modulePreload: false is Vite's own way to say that a page announces nothing
        if (!bundle || !chunk || build.modulePreload === false || experimental.renderBuiltUrl)
          return;
        const near = base === '' || base === './';
        // a copy of this page in /es/ would look for them next to itself
        if (near && cfg.routing !== 'no-prefix') return;
        if (!loadsApp(chunk, bundle)) return;
        const chunks = Object.values(bundle).filter((file) => file.type === 'chunk');
        return announceLanguages(cfg, html, (locale) => {
          const id = LOCALE_MODULE_PREFIX + locale;
          const file = chunks.find((it) => it.moduleIds.includes(id))?.fileName;
          if (!file) return undefined;
          return near ? posix.relative(posix.dirname(path), `/${file}`) : base + file;
        });
      },
    },

    // before Vite tells the page to update: its messages are read in order, so the text goes first
    async hotUpdate({ type, file, read }) {
      if (type === 'delete' || this.environment.name !== 'client') return;
      if (!isTransformTarget(file) || !included(file)) return;
      if (take(transformSource(await read(), file, registry).messages)) push(false);
    },

    buildEnd() {
      if (!isBuild) return;
      scan = undefined;
      runBuildGate(cfg, registry, options.failOnMissing);
    },
  };
}
