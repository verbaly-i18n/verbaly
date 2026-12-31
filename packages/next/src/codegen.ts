import type { Catalogs, ResolvedConfig } from '@verbaly/compiler';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { reportDev, type CodeTexts } from './report';
import { generateServerModule } from './root-params';

export type Compiler = typeof import('@verbaly/compiler');
export type Registry = Awaited<ReturnType<Compiler['extractProject']>>;

export interface RequestOptions {
  cookie?: string | false;
  fallback?: string;
}

export const GENERATED_DIR = '.verbaly';

export function generatedDir(root: string): string {
  return join(root, GENERATED_DIR);
}

// content compare: identical rewrites must not retrigger the bundler
function writeIfChanged(file: string, content: string): boolean {
  try {
    if (readFileSync(file, 'utf8') === content) return false;
  } catch {
    // new file
  }
  writeFileSync(file, content);
  return true;
}

// dev pipeline shared by withVerbaly and the watcher: the compiler's sync, then the runtime modules
export async function syncAndWrite(
  compiler: Compiler,
  cfg: ResolvedConfig,
  catalogs: Catalogs,
  registry: Registry,
  requestOptions: RequestOptions,
  previous?: CodeTexts,
  live = true,
): Promise<CodeTexts> {
  // 'changed': a catalog nothing happened to keeps the formatting its author gave it
  const result = await compiler.syncProject(cfg, {
    registry,
    catalogs,
    write: 'changed',
    dryRun: !live,
  });
  // a dry run writes no types, and a key a catalog edit added still has to type-check
  if (!live) compiler.writeDts(cfg, result.catalogs[cfg.sourceLocale] ?? {});
  writeGeneratedModules(compiler, cfg, result.catalogs, requestOptions);
  return reportDev(compiler, cfg, result, previous);
}

// real-file replacement for virtual:verbaly: Turbopack has no virtual modules
export function writeGeneratedModules(
  compiler: Compiler,
  cfg: ResolvedConfig,
  catalogs: Catalogs,
  requestOptions: RequestOptions = {},
  // the scan of a build: the browser then gets a module of its own, with what its pages use
  registry?: Registry,
): boolean {
  const dir = generatedDir(cfg.root);
  const localeDir = join(dir, 'locale');
  mkdirSync(localeDir, { recursive: true });

  let changed = writeIfChanged(join(dir, '.gitignore'), '*\n');

  // these files are the client module here: the compiler decides what it carries, as for Vite
  const shared = {
    localeImport: (locale: string) => `./locale/${locale}.js`,
    formatsImport: './formats.js',
    extraExports: `export const requestOptions = ${JSON.stringify(requestOptions)};\n`,
  };
  const target = registry && 'server';
  const modules = compiler.clientModules(cfg, catalogs, { ...shared, target });
  changed = writeIfChanged(join(dir, 'index.js'), modules.runtime()) || changed;
  const browser =
    registry && compiler.clientModules(cfg, catalogs, { ...shared, target: 'browser', registry });
  if (browser) {
    changed = writeIfChanged(join(dir, 'client.js'), browser.runtime()) || changed;
    changed = writeIfChanged(join(dir, 'formats.js'), browser.formats()) || changed;
  }

  const files = new Map<string, string>();
  const pages: string[] = [];
  for (const locale of cfg.locales) {
    files.set(`${locale}.js`, modules.locale(locale));
    // the source ships with the code, and getVerbalyProps never sends it
    const page = locale === cfg.sourceLocale ? undefined : browser?.page(locale);
    if (page === undefined) continue;
    files.set(`${locale}.page.js`, page);
    pages.push(locale);
  }
  changed = writeIfChanged(join(dir, 'server.js'), generateServerModule(cfg, pages)) || changed;
  for (const [file, content] of files) {
    changed = writeIfChanged(join(localeDir, file), content) || changed;
  }
  for (const file of readdirSync(localeDir)) {
    if (!files.has(file)) {
      rmSync(join(localeDir, file));
      changed = true;
    }
  }
  return changed;
}
