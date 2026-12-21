import type { McpServer } from '@modelcontextprotocol/server';
import {
  approveAsAgent,
  counted,
  extractProject,
  formatAgentApproval,
  formatRejected,
  writeDrafts,
} from '@verbaly/compiler';
import { z } from 'zod';
import {
  afterSaving,
  lockData,
  lockLine,
  lockOutput,
  relativeTo,
  reply,
  rootInput,
  writes,
  type ToolContext,
} from './shared';

export function registerWriteDrafts(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'verbaly_write_drafts',
    {
      title: 'Save translations an agent wrote',
      description:
        "Save translations you wrote yourself, so neither a catalog nor the state file is ever edited by hand. Each one is checked the way verbaly_translate checks a provider (params, rich tags and plural cases must survive), written only for keys the source catalog has, and marked as a draft awaiting review. Existing translations are kept unless overwrite is set, which is how an outdated one gets rewritten. A person reads the drafts (verbaly_drafts lists them) and approves them. Where the project config says review: 'agent', set approve to save and approve in one step, signed as an agent's; verbaly_approve does it later.",
      inputSchema: z.object({
        root: rootInput,
        locale: z.string().describe("Target locale, one of the project's non-source locales"),
        entries: z
          .array(z.object({ key: z.string(), text: z.string() }))
          .describe('The translations, by catalog key'),
        overwrite: z
          .boolean()
          .optional()
          .describe('Replace translations that already exist, for example outdated ones'),
        approve: z
          .boolean()
          .optional()
          .describe(
            "Approve them too, as an agent, in a project whose config says review: 'agent'. Anywhere else they are saved as drafts and notApproved says why",
          ),
      }),
      outputSchema: z.object({
        written: z.array(z.string()).describe('Saved as drafts, still to be reviewed'),
        kept: z
          .array(z.string())
          .describe('Already translated, left as they were (overwrite replaces them)'),
        invalid: z
          .array(z.string())
          .describe('Rejected: empty, or the params, tags or plural cases were not preserved'),
        rejected: z
          .array(z.object({ key: z.string(), reason: z.string() }))
          .describe('What each invalid one lost, so it can be written again'),
        unknown: z.array(z.string()).describe('Not in the source catalog, so nothing was written'),
        approved: z
          .array(z.string())
          .describe('With approve: approved by an agent, and read by no person yet'),
        overDoubts: z
          .array(z.object({ key: z.string(), reasons: z.array(z.string()) }))
          .describe('Approved although something looked wrong, with what: tell the person'),
        notApproved: z
          .string()
          .optional()
          .describe('With approve: why they stay drafts in this project'),
        lock: lockOutput,
      }),
      annotations: writes(true),
    },
    ctx.guarded(async ({ root, locale, entries, overwrite, approve }) => {
      const cfg = await ctx.config(root);
      // checked against the text that ships, the one verbaly_missing reads it against
      const registry = await extractProject(cfg);
      const { lock, reasons, ...result } = writeDrafts(cfg, locale, entries, {
        overwrite,
        registry,
      });
      const signs = approve === true && cfg.review === 'agent' && result.written.length > 0;
      const written = new Set(result.written);
      const signed = signs
        ? approveAsAgent(
            cfg,
            locale,
            entries.filter(({ key }) => written.has(key)),
            registry,
          )
        : undefined;
      // the texts are saved either way: only the signature needs the line in the config
      const notApproved =
        approve && cfg.review !== 'agent'
          ? "a person approves in this project: when they ask you to, add review: 'agent' to the Verbaly config, tell them, and use verbaly_approve"
          : undefined;
      const lines: string[] = [];
      if (signed) {
        lines.push(`${locale}: +${result.written.length} saved`);
        lines.push(...formatAgentApproval(locale, signed));
      } else if (result.written.length > 0) {
        lines.push(
          `${locale}: +${result.written.length} saved as drafts, ${afterSaving(cfg, true)}`,
        );
      }
      if (notApproved) lines.push(`not approved: ${notApproved}`);
      if (result.kept.length > 0) {
        lines.push(
          `${locale}: ${result.kept.length} already translated, kept: ${result.kept.join(', ')}`,
        );
      }
      lines.push(...formatRejected(locale, reasons));
      if (result.unknown.length > 0) {
        lines.push(
          `${locale}: ${counted(result.unknown.length, 'unknown key')} not in the source catalog: ${result.unknown.join(', ')}`,
        );
      }
      lines.push(...lockLine(lock, cfg.root));
      const data = {
        ...result,
        rejected: Object.entries(reasons).map(([key, reason]) => ({ key, reason })),
        approved: signed?.approved ?? [],
        overDoubts: signed?.overDoubts ?? [],
        ...(notApproved && { notApproved }),
        ...lockData(lock, relativeTo(cfg.root)),
      };
      return reply(lines.length > 0 ? lines.join('\n') : 'nothing to save', data);
    }),
  );
}
