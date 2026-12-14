import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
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
        "Approve machine translations yourself, in a project whose config says review: 'agent'. Anywhere else it is refused and a person approves: add that line only when the person asked you to approve for them, and tell them you did. Read each draft against its source first (verbaly_drafts lists both) and send the words you read: a text that changed since is not approved. A draft with something doubtful, such as a number that changed, stays for a person with the reason; if the translation is wrong, write it again with verbaly_write_drafts. An approval is recorded as an agent's, so Verbaly Studio and `verbaly status` never show it as read by a person.",
      inputSchema: {
        root: rootInput,
        locale: z.string().describe("Target locale, one of the project's non-source locales"),
        entries: z
          .array(z.object({ key: z.string(), text: z.string() }))
          .min(1)
          .describe(
            'The drafts you read and stand behind: each key with its translation, word for word as verbaly_drafts showed it',
          ),
      },
      outputSchema: {
        approved: z.array(z.string()).describe('Approved by an agent, and read by no person yet'),
        held: z
          .array(z.object({ key: z.string(), reasons: z.array(z.string()) }))
          .describe(
            'Still drafts, with what made each one doubtful: write it again, or a person decides',
          ),
        changed: z
          .array(z.string())
          .describe('The translation is no longer the one you sent: read it again'),
        notDrafts: z
          .array(z.string())
          .describe('Nothing to approve: a person read it already, or it has no translation'),
        lock: lockOutput,
      },
      annotations: writes(false),
    },
    ctx.guarded(async ({ root, locale, entries }) => {
      const cfg = await ctx.config(root);
      const result = approveAsAgent(cfg, locale, entries, await extractProject(cfg));
      const { lock, ...lists } = result;
      const lines = [...formatAgentApproval(locale, result), ...lockLine(lock, cfg.root)];
      return reply(lines.join('\n'), { ...lists, ...lockData(lock, relativeTo(cfg.root)) });
    }),
  );
}
