import { readFileSync } from 'node:fs';
import picomatch from 'picomatch';
import { glob } from 'tinyglobby';
import {
  DEFAULT_INCLUDE,
  SOURCE_EXTENSIONS,
  SOURCE_FILE_RE,
  type ResolvedConfig,
} from '../config/config';
import { analyzeFile } from './sfc';
import { warnOnce } from '../util/warn';
import { relativePath, slashed } from '../util/path';
import { singleQuoted } from '../util/text';

// a hint before Babel is asked: t`, t.id('…')` or a Svelte $t`
const TAGGED_HINT = /(?<![\w$.])\$?t(?:\.id\s*\([^)]*\))?\s*`/;

// folders that hold builds or vendored code, never the app's own source
export const NOT_SOURCE = [
  '**/node_modules/**',
  '**/dist/**',
  '**/build/**',
  '**/out/**',
  '**/coverage/**',
];

const built = picomatch(NOT_SOURCE);

function relativeId(cfg: ResolvedConfig, id: string): string {
  return relativePath(cfg.root, id);
}

// the include pattern that would cover a file: its top folder with the extensions extract reads
export function suggestedPattern(rel: string): string {
  const slash = rel.indexOf('/');
  return slash < 0 ? rel : `${rel.slice(0, slash)}/**/*.${SOURCE_EXTENSIONS}`;
}

// the whole line: written with the new folder alone, include would lose the ones it had
export function includeWith(cfg: ResolvedConfig, patterns: string[]): string {
  return `include: [${[...cfg.include, ...patterns].map(singleQuoted).join(', ')}]`;
}

export interface OutsideFile {
  file: string;
  pattern: string;
}

// the files a config may have left out: with the default include, only what sits beside the app
export async function outsideFiles(cfg: ResolvedConfig): Promise<string[]> {
  // include: [] turns scanning off on purpose, so nothing is outside of it
  if (cfg.include.length === 0) return [];
  const whole = cfg.include.includes(DEFAULT_INCLUDE);
  const files = await glob(
    whole ? cfg.beside.map((pattern) => pattern.replace('**', DEFAULT_INCLUDE)) : [DEFAULT_INCLUDE],
    { cwd: cfg.root, ignore: [...NOT_SOURCE, ...ownExclude(cfg)], absolute: true },
  );
  return files.sort();
}

// what the project said to leave out: the folders the default leaves out by itself are not that
function ownExclude(cfg: ResolvedConfig): string[] {
  return cfg.exclude.filter((pattern) => !cfg.beside.includes(pattern));
}

// the relative path of a project file neither include nor exclude names, judged before any read
export function outsidePath(cfg: ResolvedConfig): (id: string) => string | undefined {
  const included = picomatch(cfg.include);
  const excluded = picomatch(ownExclude(cfg));
  const beside = picomatch(cfg.beside);
  return (id) => {
    const rel = relativeId(cfg, id);
    const read = included(rel) && !beside(rel);
    return rel.startsWith('..') || read || excluded(rel) ? undefined : rel;
  };
}

// a file the build reads and extract never will: its t`…` shows the source text in every language
export function createOutsideCheck(
  cfg: ResolvedConfig,
): (code: string, id: string) => OutsideFile | undefined {
  // include: [] turns scanning off on purpose, so nothing is outside of it
  if (cfg.include.length === 0) return () => undefined;
  const outside = outsidePath(cfg);
  return (code, id) => {
    const rel = outside(id);
    if (rel === undefined || !TAGGED_HINT.test(code)) return undefined;
    // the hint matches prose too: only a real tagged template on t counts
    if (analyzeFile(code, id).tagged.length === 0) return undefined;
    return { file: id, pattern: suggestedPattern(rel) };
  };
}

// one wording for the loader, both plugins and doctor
export function formatOutside(cfg: ResolvedConfig, found: OutsideFile): string {
  return (
    `${relativeId(cfg, found.file)} uses t\`…\` outside the include of your verbaly config, so its ` +
    `texts are never extracted and show in ${cfg.sourceLocale} in every language: set ` +
    `${includeWith(cfg, [found.pattern])} (or add the file to exclude, if it is not app code)`
  );
}

// at the start, and then each file saved: never from a loader, whose result a cache can hold back
export async function reportOutsideInclude(cfg: ResolvedConfig, saved?: string): Promise<void> {
  for (const found of await filesOutsideInclude(cfg, saved)) {
    warnOnce(formatOutside(cfg, found), `outside:${found.file}`);
  }
}

// every source file outside include that writes a t`…`, of the whole project or the one saved
export async function filesOutsideInclude(
  cfg: ResolvedConfig,
  saved?: string,
): Promise<OutsideFile[]> {
  const check = createOutsideCheck(cfg);
  const outside = outsidePath(cfg);
  const files = saved === undefined ? await outsideFiles(cfg) : [slashed(saved)].filter(isSource);
  // a start walks no dot folder either: a worktree of an agent holds a copy of the whole app
  function isSource(file: string): boolean {
    const rel = relativeId(cfg, file);
    return SOURCE_FILE_RE.test(rel) && !built(rel) && !/(?:^|\/)\../.test(rel);
  }
  const found: OutsideFile[] = [];
  for (const file of files) {
    // the scan reads what include covers; reading it here as well read the project twice
    if (outside(file) === undefined) continue;
    let code: string;
    try {
      code = readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    const entry = check(code, file);
    if (entry) found.push(entry);
  }
  return found;
}
