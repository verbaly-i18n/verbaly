import type { McpServer } from '@modelcontextprotocol/server';
import { approveAsAgent, extractProject, formatAgentApproval } from '@verbaly/compiler';
import { z } from 'zod';
import {
  lockData,
  lockLine,
  lockOutput,
  relativeTo,
  reply,
  rootInput,
  writes,
  type ToolContext,
} from './shared';

export function registerApprove(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'verbaly_approve',
    {
      title: 'Approve drafts you read again',
      description:
        "Approve machine translations yourself, in a project whose config says review: 'agent'. Anywhere else it is refused and a person approves. When the person asks you to approve, in any words, they are asking for that line: add it and tell them you did. Being asked to translate is not being asked to approve. Leave entries out to approve everything that waits in a language. To approve some, send each with the words you read (verbaly_drafts lists them next to their source, with what looks doubtful): a text that changed since is not approved. The doubtful ones are your decision too: if one is wrong, write it again with verbaly_write_drafts; if it holds, approve it and tell the person which ones you approved over a doubt. A translation written for an older source text can be kept the same way. One that cannot render is never approved: write it again. An approval is recorded as an agent's, so Verbaly Studio and `verbaly status` never show it as read by a person.",
      inputSchema: z.object({
        root: rootInput,
        locale: z.string().describe("Target locale, one of the project's non-source locales"),
        entries: z
          .array(z.object({ key: z.string(), text: z.string() }))
          .min(1)
          .optional()
          .describe(
            'The drafts to approve: each key with its translation, word for word as verbaly_drafts showed it (default: all that wait in this locale)',
          ),
      }),
      outputSchema: z.object({
        approved: z.array(z.string()).describe('Approved by an agent, and read by no person yet'),
        overDoubts: z
          .array(z.object({ key: z.string(), reasons: z.array(z.string()) }))
          .describe('Approved although something looked wrong, with what: tell the person'),
        held: z
          .array(z.object({ key: z.string(), reasons: z.array(z.string()) }))
          .describe('Still drafts, because they cannot render: write them again'),
        changed: z
          .array(z.string())
          .describe('The translation is no longer the one you sent: read it again'),
        notDrafts: z
          .array(z.string())
          .describe('Nothing to approve: a person read it already, or it has no translation'),
        lock: lockOutput,
      }),
      annotations: writes(false),
    },
    ctx.guarded(async ({ root, locale, entries }) => {
      const cfg = await ctx.config(root);
      const result = approveAsAgent(cfg, locale, entries, await extractProject(cfg));
      const { lock, ...lists } = result;
      const lines = [...formatAgentApproval(locale, result), ...lockLine(lock, cfg.root)];
      return reply(lines.join('\n') || 'nothing awaiting review', {
        ...lists,
        ...lockData(lock, relativeTo(cfg.root)),
      });
    }),
  );
}
