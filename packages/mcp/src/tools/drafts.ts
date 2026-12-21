import type { McpServer } from '@modelcontextprotocol/server';
import {
  draftDoubts,
  extractProject,
  loadCatalogs,
  loadState,
  shippedCatalogs,
  targetLocales,
  unreadDrafts,
} from '@verbaly/compiler';
import { z } from 'zod';
import {
  localesInput,
  pageInput,
  pager,
  READS,
  reply,
  rootInput,
  type ToolContext,
} from './shared';

export function registerDrafts(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'verbaly_drafts',
    {
      title: 'Machine translations awaiting review',
      description:
        "Every machine translation still waiting for review, each with the source text, what the machine wrote and what looks doubtful in it, so whoever decides can read both. Read-only. A person approves them, with `verbaly review --approve` or in Verbaly Studio. Only in a project whose config says review: 'agent' do you approve them yourself, with verbaly_approve, after reading them here. For how many drafts each locale has, verbaly_status is enough; verbaly_missing lists them next to the gate.",
      inputSchema: z.object({
        root: rootInput,
        locales: localesInput,
        ...pageInput,
      }),
      outputSchema: z.object({
        total: z.number().describe('How many wait in all, on this page or not'),
        entries: z.array(
          z.object({
            locale: z.string(),
            key: z.string(),
            source: z.string().describe('What the message says in the source locale'),
            translated: z.string().describe('What the machine wrote, still unreviewed'),
            doubts: z
              .array(z.string())
              .describe(
                'What looks wrong in it, such as a number that changed: write it again with verbaly_write_drafts, or, where an agent approves, approve it if it holds and tell the person',
              ),
          }),
        ),
      }),
      annotations: READS,
    },
    ctx.guarded(async ({ root, locales, ...page }) => {
      const cfg = await ctx.config(root);
      const catalogs = loadCatalogs(cfg);
      // the text that ships is the one a draft has to say again
      const shipped = shippedCatalogs(cfg, catalogs, await extractProject(cfg));
      const source = shipped[cfg.sourceLocale] ?? {};
      const state = loadState(cfg);
      const pending = unreadDrafts(cfg, catalogs, state).waiting;
      // a name the project lacks is an error, never a language with nothing awaiting review
      const wanted = targetLocales(cfg, locales);
      const doubts = draftDoubts(cfg, shipped, state, wanted);
      const all = Object.entries(pending)
        .filter(([locale]) => wanted.includes(locale))
        .flatMap(([locale, keys]) => keys.map((key) => ({ locale, key })));
      const { cut, rest } = pager(page);
      const entries = cut(all).map(({ locale, key }) => ({
        locale,
        key,
        source: source[key] ?? '',
        translated: catalogs[locale]?.[key] ?? '',
        doubts: doubts[locale]?.[key] ?? [],
      }));
      const body = all.length
        ? entries
            .map(
              (e) => `[${e.locale}] ${e.key}
  source: ${e.source}
  draft:  ${e.translated}${e.doubts.map((doubt) => `\n  doubt:  ${doubt}`).join('')}`,
            )
            .concat(rest('drafts', all.length))
            .join('\n')
        : 'nothing awaiting review';
      return reply(body, { total: all.length, entries });
    }),
  );
}
