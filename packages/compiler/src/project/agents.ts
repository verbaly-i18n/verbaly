import { appendFileSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { withLineEndings } from '../util/eol';

// the two files a coding agent always reads; init adds to one that is there and creates none
const AGENT_FILES = ['AGENTS.md', 'CLAUDE.md'];

export interface AgentNotes {
  // the files the section was added to now
  added: string[];
  // the files that are there and could not take it
  blocked: string[];
  // whether an agent that opens the project reads about Verbaly, from now or from before
  told: boolean;
}

function section(catalog: string): string {
  return `## Translations (Verbaly)

- Write new text in the code, as \`\` t\`Hello \${name}\` \`\`, then run \`npx verbaly extract\`. Where the code already calls \`t('some.key')\`, add the text to \`${catalog}\` instead.
- Run \`npx verbaly check\` before you finish. It lists every missing or broken translation.
- When you translate, keep every \`{param}\` and \`<tag>\`, and save your work as drafts: with the \`verbaly_write_drafts\` tool, or with \`npx verbaly export --missing --format csv\`, the \`target\` column filled in, and \`npx verbaly import <file> --draft\`.
- A person approves drafts, in \`npx verbaly studio\` or with \`npx verbaly review --approve\`. Never edit \`verbaly.lock\`. When you are asked to approve them, put \`review: 'agent'\` in the Verbaly config and say so. From then on, save and approve at once: \`approve: true\` in \`verbaly_write_drafts\`, or \`npx verbaly import <file> --agent\`. \`npx verbaly review --approve\` approves what was waiting.
- Docs for agents: https://verbaly.dev/llms.txt
`;
}

export function tellAgents(root: string, catalog: string): AgentNotes {
  const added: string[] = [];
  const blocked: string[] = [];
  let told = false;
  for (const name of AGENT_FILES) {
    const file = join(root, name);
    try {
      if (!statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
      const text = readFileSync(file, 'utf8');
      // read after the one before was written: a CLAUDE.md that links to AGENTS.md has it by now
      if (/verbaly/i.test(text) || (told && /agents\.md/i.test(text))) {
        told = true;
        continue;
      }
      // a NUL is UTF-16, as > writes in Windows PowerShell: UTF-8 at its end would garble it
      if (text.includes('\u0000')) {
        blocked.push(name);
        continue;
      }
      const gap = text.trim() === '' ? '' : text.endsWith('\n') ? '\n' : '\n\n';
      appendFileSync(file, withLineEndings(gap + section(catalog), text));
      added.push(name);
      told = true;
    } catch {
      blocked.push(name);
    }
  }
  return { added, blocked, told };
}
