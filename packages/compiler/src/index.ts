// Layer 1: what a project using verbaly touches, its config file and a custom translate provider.
export type {
  BundleConfig,
  GlossaryEntry,
  RedirectConfig,
  RenderConfig,
  ResolvedConfig,
  ReviewMode,
  TranslateConfig,
  VerbalyConfig,
} from './config/config';
export type {
  TranslateFailure,
  TranslateProgress,
  TranslateProvider,
  TranslateRequest,
} from './exchange/translate';

// Layer 2: what builds an integration; the seven first-party packages consume exactly this.
export { loadConfig, resolveConfig, targetLocales } from './config/config';
// both are public for @verbaly/studio: one broken locale, and old revisions read straight from git
export { loadCatalogs, parseCatalog, readCatalog, writeCatalog } from './catalog/catalog';
export type { Catalog, Catalogs } from './catalog/catalog';

export { collectOrigins, extractProject } from './scan/extract';
export { syncCatalogs } from './scan/sync';
export type { SyncResult } from './scan/sync';
// shippedCatalogs is public because Studio and the MCP server read the text a build ships
export { shippedCatalogs } from './scan/sync';
// the one path from the code to the catalogs: the CLI, the MCP server, Studio and next dev
export { syncProject } from './project/project';
export type { SyncProjectResult } from './project/project';
// the one translate run: the CLI, the MCP server and Studio write a finished run through it
export { translateProject } from './project/translate';
export type { TranslateProjectOptions, TranslateProjectResult } from './project/translate';
// an agent's approval, for verbaly_approve and the CLI: only where the config lets an agent review
export { approveAsAgent, draftDoubts, formatAgentApproval } from './project/approve';
export type { AgentApproval, AgentRead, HeldDraft } from './project/approve';
export { MessageRegistry } from './scan/registry';
export { stableKey } from './util/key';

export { generateDts, writeDts } from './emit/codegen';
// the import the docs teach for the project's module; bundler hosts match it before resolving
export { APP_ID, LOCALE_IMPORT } from './util/ids';
export type { DtsOptions } from './emit/codegen';
export { HOT_MESSAGES } from './emit/codegen';

// clientModules is the one way to what the browser gets, with a bundler or without one (Turbopack)
export {
  LOCALE_MODULE_PREFIX,
  RESOLVED_VIRTUAL_ID,
  clientModules,
  createSourceFilter,
  isTransformTarget,
  loadVirtualModule,
  resolveVirtualId,
  runBuildGate,
  transformSource,
  writeBuildTypes,
} from './emit/plugin';
// a page that names the files of its language, so they come along with its script
export { announceLanguages } from './emit/announce';
export { SOURCE_FILE_RE } from './config/config';
export type { ClientModules, PluginOptions } from './emit/plugin';
export { transformCode } from './scan/transform';
// next, vite and unplugin say it when they start: a file outside include that writes a t`…`
export { reportOutsideInclude } from './scan/scope';
export type { TransformResult } from './scan/transform';

export { check } from './gate/check';
export { formatCheckResult, formatCheckWarnings } from './gate/report';
// DRAFTS_WAIT is public so the MCP server sends a person to the same place the commands do
export { DRAFTS_WAIT } from './gate/report';
// relativeCheck is public because the MCP server and Studio both show a result against the project
export { relativeCheck } from './gate/check';
// public because the dev servers and the MCP server word every finding the way extract does
export { createDevReporter, formatFinding, formatMoves } from './gate/findings';
export type { DevReporter, Finding } from './gate/findings';
export type {
  BrokenEntry,
  CheckResult,
  CollisionEntry,
  DivergentEntry,
  ExtraEntry,
  MissingEntry,
  OutdatedEntry,
  SourceSite,
  UnknownEntry,
} from './gate/check';
// both are public because Studio has to run the same two checks the gate runs before it writes
export { formatRejected, validateMessage, validatePair } from './gate/validate';
// StructureIssue is what those two return, so typed code cannot hold a result without it
export type { IssueSeverity, StructureIssue } from './gate/validate';

// the doubts worth a person's eyes: Studio shows them, and an agent cannot approve over one
export { triageLocale } from './gate/triage';
export type { TriageReason, TriageResult, TriageSignal } from './gate/triage';

export { formatStatusResult, status } from './gate/status';
export type { LocaleStatus, StatusResult } from './gate/status';

export { counted } from './util/text';
// isAgent is public because Studio never prints its key where an agent reads it
export { isAgent } from './util/agent';
// formatCliError is public so a new entry point prefixes [verbaly] the one documented way
export { formatCliError } from './cli/run';

// clearDrafts is public because @verbaly/studio is where a person approves what a machine wrote.
export { clearDrafts, effectiveDrafts, loadDrafts, markDrafts, saveDrafts } from './catalog/drafts';
// the state follows the catalogs wherever they are written: the CLI, the MCP server and dev servers
export { outdatedTranslations, unreadDrafts, updateState } from './catalog/state';
export type { UnreadDrafts } from './catalog/state';
// public because Studio puts a text back, as it was before a write or as the last commit had it
export { loadState, parseState, saveState, STATE_FILE } from './catalog/lock';
// read tolerantly where it only feeds warnings, and recorded wherever a translation is written
export { recordTranslations } from './catalog/state';
export { readState } from './catalog/lock';
export type { TranslationWrite } from './catalog/state';
export type { AgentApprovals, Drafts, Fingerprints, State } from './catalog/lock';

export { formatTranslateFailures, resolveProvider, writeDrafts } from './exchange/translate';
export type { DraftEntry, WriteDraftsResult } from './exchange/translate';

// watchTree is public because @verbaly/next watches its dev tree with the same walk the CLI uses
export { watchTree } from './emit/watch';
export type { TreeOptions } from './emit/watch';

// formatDoctorHealth: the CLI and verbaly_doctor say the same verdict under the same entries
export { doctor, formatDoctorEntry, formatDoctorHealth } from './project/doctor';
export { init } from './project/init';
export type { Host, InitOptions, InitResult } from './project/init';
export type { DoctorEntry, DoctorResult } from './project/doctor';

// formatWrapResult is public because verbaly_wrap says a run in the words the CLI uses
export { formatWrapResult, wrapProject } from './scan/wrap';
export type {
  WrapBlocked,
  WrapBound,
  WrapEntry,
  WrapOptions,
  WrapOutside,
  WrapResult,
  WrapSkip,
} from './scan/wrap';

export { formatRenderWarnings, renderSite } from './emit/site';
export type { RenderSiteOptions, RenderSiteResult } from './emit/site';
