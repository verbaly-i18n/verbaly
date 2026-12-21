import type { McpServer } from '@modelcontextprotocol/server';
import {
  check,
  extractProject,
  formatCheckResult,
  formatCheckWarnings,
  loadCatalogs,
  loadState,
  readState,
  relativeCheck,
  targetLocales,
  unreadDrafts,
  type CheckResult,
} from '@verbaly/compiler';
import { z } from 'zod';
import {
  byLocale,
  localesInput,
  pageInput,
  pager,
  perLocale,
  perLocaleEntries,
  READS,
  reply,
  rootInput,
  sourceSite,
  type ToolContext,
} from './shared';

// the lists of the gate, each cut to a page of its own
const LISTS = [
  'missing',
  'unknown',
  'broken',
  'extra',
  'collisions',
  'divergent',
  'outdated',
] as const satisfies readonly (keyof CheckResult)[];
type ListName = (typeof LISTS)[number];
type Totals = Record<ListName, z.ZodNumber>;

export function registerMissing(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'verbaly_missing',
    {
      title: 'Missing and broken translations',
      description:
        'The gate `verbaly check` runs in CI, as lists: missing translations, unknown keys, keys written with two texts (collisions: every place shows the first text) and translations that cannot render what the source renders. A dropped {param}, a lost rich tag or a flattened plural block is that last kind. Warnings never fail the gate and are listed too: an incomplete plural set for the locale, keys only a translation has (extra), texts the code and the source catalog disagree on (divergent: the text in the code ships) and translations written for an older source text (outdated). With drafts set, it also lists the machine translations awaiting review. Read-only. For counts use verbaly_status, to review drafts with their source text verbaly_drafts, for setup problems verbaly_doctor. A long list comes a page at a time: fill what it names and ask again, or name one language in locales.',
      inputSchema: z.object({
        root: rootInput,
        drafts: z.boolean().optional().describe('Also list machine translations awaiting review'),
        locales: localesInput,
        ...pageInput,
      }),
      outputSchema: z.object({
        ok: z
          .boolean()
          .describe(
            'Whether `verbaly check` would pass, for every language of the project (warnings never fail it)',
          ),
        totals: z
          .object(Object.fromEntries(LISTS.map((name) => [name, z.number()])) as Totals)
          .describe('How long each list is in all, on this page or not'),
        missing: z.array(
          z.object({ locale: z.string(), key: z.string(), source: z.string().optional() }),
        ),
        unknown: z.array(z.object({ key: z.string(), files: z.array(z.string()) })),
        broken: z.array(
          z.object({
            locale: z.string(),
            key: z.string(),
            severity: z.enum(['error', 'warning']),
            issue: z.string(),
          }),
        ),
        extra: z
          .array(z.object({ locale: z.string(), key: z.string(), files: z.array(z.string()) }))
          .describe(
            'Keys only a translation has; files are where the code reads one, which the source language then shows as the key itself. Never fails the gate',
          ),
        collisions: z
          .array(z.object({ key: z.string(), sites: z.array(sourceSite) }))
          .describe(
            'One key, several texts: every place shows the first site, so it fails the gate. Give each text its own key',
          ),
        divergent: z
          .array(z.object({ key: z.string(), catalog: z.string(), code: sourceSite }))
          .describe(
            "The source catalog says one text and the code another: the code's text ships. Never fails the gate",
          ),
        outdated: perLocaleEntries.describe(
          'Translations written for an older source text: rewrite them, or a human keeps them with verbaly review --approve. Never fails the gate',
        ),
        unreviewed: perLocale,
        stateProblem: z
          .string()
          .optional()
          .describe('The state file could not be read, so outdated translations are not listed'),
      }),
      annotations: READS,
    },
    ctx.guarded(async ({ root, drafts, locales, ...page }) => {
      const cfg = await ctx.config(root);
      const wanted = locales && new Set(targetLocales(cfg, locales));
      const registry = await extractProject(cfg);
      const catalogs = loadCatalogs(cfg);
      // asked for drafts, the state has to be readable; otherwise it only feeds a warning
      const { state, problem } = drafts
        ? { state: loadState(cfg), problem: undefined }
        : readState(cfg);
      const result = check(cfg, catalogs, registry, state.fingerprints);
      const inWanted = (entry: { locale?: string }): boolean =>
        !wanted || entry.locale === undefined || wanted.has(entry.locale);
      const { cut, rest } = pager(page);
      const totals = {} as Record<ListName, number>;
      const shown = { ...result };
      for (const name of LISTS) {
        const whole = (result[name] as { locale?: string }[]).filter(inWanted);
        totals[name] = whole.length;
        (shown[name] as unknown[]) = cut(whole);
      }
      const waiting = drafts ? byLocale(unreadDrafts(cfg, catalogs, state).waiting) : [];
      const unreviewed = waiting
        .filter(inWanted)
        .map(({ locale, keys }) => ({ locale, keys: cut(keys), total: keys.length }));

      const lines: string[] = [];
      const failing = formatCheckResult(shown, cfg.root);
      if (failing) lines.push(failing);
      const warnings = formatCheckWarnings(shown, cfg.root);
      if (warnings) lines.push(`warnings (the gate still passes):\n${warnings}`);
      for (const { locale, keys, total } of unreviewed) {
        if (total) lines.push(`[${locale}] ${total} unreviewed: ${keys.join(', ')}`);
        lines.push(...rest(`unreviewed in ${locale}`, total));
      }
      for (const name of LISTS) lines.push(...rest(name, totals[name]));
      if (problem) lines.push(`${problem}, so outdated translations are not listed`);
      // the languages asked for can be done while another one keeps the gate shut
      const done = result.ok
        ? 'all translations complete'
        : `${locales?.join(', ')}: complete, and \`verbaly check\` still fails for the rest of the project`;
      return reply(lines.length === 0 ? done : lines.join('\n'), {
        ...relativeCheck(cfg.root, shown),
        totals,
        unreviewed: unreviewed.map(({ locale, keys }) => ({ locale, keys })),
        ...(problem && { stateProblem: problem }),
      });
    }),
  );
}
