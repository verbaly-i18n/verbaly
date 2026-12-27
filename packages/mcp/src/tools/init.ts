import type { McpServer } from '@modelcontextprotocol/server';
import { init } from '@verbaly/compiler';
import { z } from 'zod';
import { reply, rootInput, writes, type ToolContext } from './shared';

export function registerInit(server: McpServer, ctx: ToolContext): void {
  server.registerTool(
    'verbaly_init',
    {
      title: 'Set up Verbaly in a project',
      description:
        'Create the config file and the locale catalogs, detect the bundler or meta-framework and connect Verbaly to its config (what `verbaly init --no-install` does). It installs nothing: next opens with the install command for the packages the project lacks, which its config now imports, so run it right after. A config or a catalog already there is kept, a build config it cannot read for sure is left alone with the line to add in next, and running it again changes nothing; an AGENTS.md or CLAUDE.md at the root gets a short section on the cycle added at its end, once. Use it when verbaly_doctor finds no config; once the project is set up, verbaly_doctor is the one to run.',
      inputSchema: z.object({
        root: rootInput,
        dir: z.string().optional().describe('Directory for the catalogs (default: locales)'),
        sourceLocale: z.string().optional().describe('The language you write in (default: en)'),
        locales: z.array(z.string()).optional().describe('Every locale, source included'),
      }),
      outputSchema: z.object({
        created: z.array(z.string()).describe('Files written, relative to the project root'),
        skipped: z.array(z.string()).describe('Files already there, left untouched'),
        installed: z
          .array(z.string())
          .describe('Always empty here: the install is the first of next'),
        connected: z
          .array(z.string())
          .describe(
            'Files of the project edited to connect Verbaly: the build config and, in Next.js and SvelteKit, the layout',
          ),
        host: z
          .string()
          .optional()
          .describe('Bundler or meta-framework detected from the dependencies'),
        configFile: z.string(),
        next: z.array(z.string()).describe('What is still to do, in order'),
        renamed: z
          .array(z.object({ from: z.string(), to: z.string() }))
          .describe('Locales written with the hyphen a locale tag takes (pt_BR became pt-BR)'),
        refused: z
          .array(z.string())
          .describe('Locales left out: not a locale tag, and no sure way to fix one'),
        found: z
          .string()
          .optional()
          .describe('Catalogs the project already had, which the new config points at'),
        agents: z
          .array(z.string())
          .describe('AGENTS.md or CLAUDE.md files that got a section on the cycle in this call'),
      }),
      annotations: writes(false),
    },
    ctx.guarded(async ({ root, dir, sourceLocale, locales }) => {
      const result = await init({ root: root ?? ctx.root, dir, sourceLocale, locales });
      const lines: string[] = [];
      if (result.created.length) lines.push(`created: ${result.created.join(', ')}`);
      if (result.skipped.length) lines.push(`kept (already there): ${result.skipped.join(', ')}`);
      for (const { from, to } of result.renamed) lines.push(`wrote ${to} for ${from}`);
      for (const locale of result.refused) {
        lines.push(`left out "${locale}": it is not a locale tag, use one like es or pt-BR`);
      }
      if (result.found) lines.push(`catalogs: ${result.found}, kept where they already are`);
      if (result.host) lines.push(`detected: ${result.host}`);
      if (result.connected.length) lines.push(`connected: ${result.connected.join(', ')}`);
      if (result.agents.length) {
        lines.push(`coding agents: added a Verbaly section to ${result.agents.join(' and ')}`);
      }
      lines.push(...result.next.map((step, i) => `${i + 1}. ${step}`));
      return reply(lines.join('\n'), { ...result });
    }),
  );
}
