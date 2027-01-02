import type { McpServer } from '@modelcontextprotocol/server';
import { counted, formatWrapResult, wrapProject } from '@verbaly/compiler';
import { z } from 'zod';
import { reply, rootInput, writes, type ToolContext } from './shared';

export function registerWrap(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'verbaly_wrap',
    {
      title: 'Wrap hardcoded JSX text',
      description:
        'Find hardcoded user-visible text in JSX/TSX files and wrap it in a t tagged template so the compiler can extract it (what `verbaly wrap` does). This is how an existing codebase is onboarded, and verbaly_extract then adds the wrapped texts to the catalogs. It only reports unless write is set, and text already wrapped is skipped, so running it again is safe. A sentence with marked words or a link goes whole in a <Trans>. Text it cannot wrap safely (an expression rendering JSX, a plural written in code) is listed as needing a human. Where a component plainly has no t, it also adds the line and the import that bring it, listed in bound. Where that is in doubt the file is not written, because the rewrite would not compile: it comes back in blocked, with the binding this project needs there, so you can add it and run again.',
      inputSchema: z.object({
        root: rootInput,
        write: z.boolean().optional().describe('Apply the rewrites instead of only reporting'),
      }),
      outputSchema: z.object({
        files: z.number().describe('JSX/TSX files scanned'),
        write: z.boolean(),
        changed: z.array(z.string()).describe('Files the rewrite touched, or would touch'),
        wrapped: z.array(
          z.object({
            file: z.string(),
            line: z.number(),
            text: z.string(),
            kind: z
              .enum(['text', 'attribute', 'rich'])
              .describe('rich: a sentence with marked words, which goes in a <Trans>'),
            attribute: z.string().optional(),
          }),
        ),
        skipped: z.array(
          z.object({ file: z.string(), line: z.number(), text: z.string(), reason: z.string() }),
        ),
        bound: z
          .array(
            z.object({
              file: z.string(),
              components: z.array(z.string()),
              line: z.string(),
              from: z.string(),
            }),
          )
          .describe('Files whose components had no t, with the line and the package that bring it'),
        blocked: z.array(
          z.object({
            file: z.string(),
            texts: z.number(),
            client: z.boolean(),
            binding: z
              .string()
              .describe('What to write or rename so t is in scope, for this framework'),
          }),
        ),
        outside: z
          .array(z.object({ pattern: z.string(), files: z.array(z.string()), texts: z.number() }))
          .describe(
            'Folders with hardcoded texts that include leaves out, so nothing there was read',
          ),
        include: z
          .string()
          .optional()
          .describe('The include line for the verbaly config that takes those folders in'),
      }),
      annotations: writes(true),
    },
    ctx.guarded(async ({ root, write }) => {
      const cfg = await ctx.config(root);
      const result = await wrapProject(cfg, { write });
      // the compiler's words, the ones the CLI prints: a total a write would not keep misleads
      const report = formatWrapResult(result, write === true);
      const scanned = `, of ${counted(result.files, 'file')} scanned`;
      const lines = [`${report.counts}${scanned}`, ...report.lines];
      if (result.blocked.length > 0) {
        lines.push(
          '  next: make t reach those texts, run verbaly_wrap with write again, then verbaly_extract',
        );
      } else if (write && report.files > 0) {
        lines.push('  next: run verbaly_extract');
      }
      return reply(lines.join('\n'), { ...result, write: write === true });
    }),
  );
}
