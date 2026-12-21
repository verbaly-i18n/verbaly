import type { McpServer } from '@modelcontextprotocol/server';
import { formatRejected, formatTranslateFailures, translateProject } from '@verbaly/compiler';
import { z } from 'zod';
import {
  afterSaving,
  byLocale,
  lockData,
  lockLine,
  lockOutput,
  perLocale,
  relativeTo,
  reply,
  rootInput,
  writes,
  type ToolContext,
} from './shared';

export function registerTranslate(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'verbaly_translate',
    {
      title: 'Machine-translate missing entries',
      description:
        'Fill missing translations with the configured provider (what `verbaly translate` does). The default provider is Claude, which needs @anthropic-ai/sdk and ANTHROPIC_API_KEY. Every new translation is saved as a draft awaiting review (verbaly_drafts lists them), never as an approved one. Each language is saved as soon as its last batch lands, so a run that is cut keeps the languages it finished. A batch the provider never answers, or a language whose file cannot be saved, is reported in failed and everything else stays written, so a retry only asks for what is left. dryRun lists what would be translated without calling the provider. A locale the project does not have is an error that lists the ones it has, never an empty result. To see what is missing first, use verbaly_missing; to save translations you wrote yourself, verbaly_write_drafts.',
      inputSchema: z.object({
        root: rootInput,
        locales: z.array(z.string()).optional().describe('Target locales (default: all)'),
        dryRun: z
          .boolean()
          .optional()
          .describe('List missing entries per locale, call no provider'),
      }),
      outputSchema: z.object({
        dryRun: z.boolean(),
        translated: perLocale.describe('Saved as drafts, still to be reviewed'),
        kept: perLocale.describe(
          'Written on disk by someone else while the provider worked, so left as they were',
        ),
        invalid: perLocale.describe('Rejected: params or tags were not preserved'),
        rejected: z
          .array(z.object({ locale: z.string(), key: z.string(), reason: z.string() }))
          .describe('What each invalid one lost'),
        failed: z
          .array(z.object({ locale: z.string(), keys: z.array(z.string()), error: z.string() }))
          .describe(
            'Batches the provider never answered and languages that could not be saved, safe to retry',
          ),
        pending: perLocale.describe('dryRun only: what would be translated'),
        lock: lockOutput,
      }),
      annotations: writes(false, true),
    },
    ctx.guarded(async ({ root, locales, dryRun }) => {
      const cfg = await ctx.config(root);
      // the one run the CLI and Studio take: drafts, stamps and the lock move together
      const result = await translateProject(cfg, { locales, dryRun });

      if (dryRun) {
        const pending = byLocale(result.pending);
        const lines = pending.map(
          ({ locale, keys }) => `${locale}: ${keys.length} missing: ${keys.join(', ')}`,
        );
        const data = {
          dryRun: true,
          translated: [],
          kept: [],
          invalid: [],
          rejected: [],
          failed: [],
          pending,
        };
        return reply(lines.length === 0 ? 'nothing to translate' : lines.join('\n'), data);
      }

      const data = {
        dryRun: false,
        translated: byLocale(result.written),
        kept: byLocale(result.kept),
        invalid: byLocale(result.invalid),
        rejected: Object.entries(result.reasons).flatMap(([locale, reasons]) =>
          Object.entries(reasons).map(([key, reason]) => ({ locale, key, reason })),
        ),
        failed: result.failed,
        pending: [],
        ...lockData(result.lock, relativeTo(cfg.root)),
      };
      const lines: string[] = [];
      for (const { locale, keys } of data.translated) {
        lines.push(`${locale}: +${keys.length} translated (draft)`);
      }
      for (const { locale, keys } of data.kept) {
        lines.push(`${locale}: ${keys.length} kept as written while this ran: ${keys.join(', ')}`);
      }
      for (const [locale, reasons] of Object.entries(result.reasons)) {
        lines.push(...formatRejected(locale, reasons));
      }
      lines.push(...formatTranslateFailures(result.failed));
      if (lines.length === 0) return reply('nothing to translate', data);
      lines.push(...lockLine(result.lock, cfg.root));
      if (data.translated.length > 0) {
        lines.push(`drafts: ${afterSaving(cfg, false)}`);
      }
      return reply(lines.join('\n'), data);
    }),
  );
}
