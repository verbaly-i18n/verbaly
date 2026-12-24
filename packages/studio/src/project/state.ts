import { existsSync } from 'node:fs';
import { relative } from 'node:path';
import {
  check,
  collectOrigins,
  doctor,
  effectiveDrafts,
  extractProject,
  readCatalog,
  readState,
  relativeCheck,
  shippedCatalogs,
  STATE_FILE,
  status,
  targetLocales,
  triageLocale,
  unreadDrafts,
} from '@verbaly/compiler';
import type {
  Catalogs,
  CheckResult,
  DoctorResult,
  Drafts,
  ResolvedConfig,
  ReviewMode,
  StatusResult,
  TriageResult,
} from '@verbaly/compiler';
import { scrub } from '../util/errors';
import { hasProvider } from './provider';

export interface StudioProblem {
  scope: string;
  message: string;
}

export interface StudioState {
  root: string;
  dir: string;
  sourceLocale: string;
  locales: string[];
  scanning: boolean;
  catalogs: Catalogs;
  origins: Record<string, string[]>;
  status: StatusResult;
  check: CheckResult;
  // who approves in this project: what a request for your agent asks it to do
  review: ReviewMode;
  // whether a translation run can work here at all
  provider: boolean;
  // what waits for a person, and what an agent approved and no person has read
  drafts: Drafts;
  approvedByAgent: Drafts;
  triage: Record<string, TriageResult>;
  problems: StudioProblem[];
}

// A locale nobody can parse must not take the panel down: Studio is what you open to fix it.
function readAll(cfg: ResolvedConfig): { catalogs: Catalogs; problems: StudioProblem[] } {
  // no prototype, as the runtime keeps them: a locale named __proto__ is a name like any other
  const catalogs: Catalogs = Object.create(null);
  const problems: StudioProblem[] = [];
  // an empty green panel and a wrong --root look identical, and only this line tells them apart
  if (!existsSync(cfg.dir)) {
    const dir = relative(cfg.root, cfg.dir).replaceAll('\\', '/');
    problems.push({
      scope: dir,
      message: '[verbaly] no catalogs here, run npx verbaly init or check --root',
    });
  }
  for (const locale of cfg.locales) {
    try {
      catalogs[locale] = readCatalog(cfg, locale);
    } catch (error) {
      catalogs[locale] = {};
      problems.push({
        scope: locale,
        message: scrub(error, cfg.root),
      });
    }
  }
  return { catalogs, problems };
}

// One shot and unpaginated: the biggest catalog we know is past 1600 messages, instant locally.
export async function buildState(cfg: ResolvedConfig): Promise<StudioState> {
  const { catalogs: files, problems } = readAll(cfg);
  const registry = await extractProject(cfg);
  // what a person reads is the text that ships, the one a save is checked and stamped against
  const catalogs = shippedCatalogs(cfg, files, registry, { newKeys: false });
  // a lock nobody can parse is the other file Studio is there to fix: it degrades like a catalog
  const { state: sidecar, problem } = readState(cfg);
  if (problem) problems.push({ scope: STATE_FILE, message: scrub(problem, cfg.root) });
  const live = effectiveDrafts(sidecar.drafts, catalogs);
  const { waiting, byAgent } = unreadDrafts(cfg, catalogs, sidecar);

  for (const { file, message } of registry.parseErrors()) {
    problems.push({
      scope: relative(cfg.root, file).replaceAll('\\', '/'),
      message: scrub(message, cfg.root),
    });
  }

  const perLocale: Record<string, TriageResult> = Object.create(null);
  for (const locale of targetLocales(cfg)) {
    perLocale[locale] = triageLocale(cfg, catalogs, locale, live);
  }

  const found = check(cfg, catalogs, registry, sidecar.fingerprints);
  return {
    root: cfg.root,
    dir: cfg.dir,
    sourceLocale: cfg.sourceLocale,
    locales: cfg.locales,
    // with include: [] nothing is scanned, so an empty origins map is off, not "none found"
    scanning: cfg.include.length > 0,
    catalogs,
    origins: await collectOrigins(cfg, registry),
    // the counts read the verdict of the list, so every text is judged once
    status: status(
      cfg,
      catalogs,
      registry,
      live,
      sidecar.fingerprints,
      sidecar.approvedByAgent,
      found,
    ),
    // check() names the files a key was used in by absolute path, origins already do not
    check: relativeCheck(cfg.root, found),
    review: cfg.review,
    provider: hasProvider(cfg),
    drafts: waiting,
    approvedByAgent: byAgent,
    triage: perLocale,
    problems,
  };
}

export function health(cfg: ResolvedConfig): Promise<DoctorResult> {
  return doctor(cfg);
}
