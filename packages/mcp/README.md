<p align="center">
  <br />
  <img src="https://raw.githubusercontent.com/verbaly-i18n/verbaly/develop/assets/lockup-npm.svg" alt="Verbaly" height="64" />
</p>

<p align="center"><em>MCP server for Verbaly: setup, diagnosis, onboarding, extraction, coverage and machine translation as tools for coding agents, plus resources that let them read your catalogs.</em></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@verbaly/mcp"><img src="https://img.shields.io/npm/v/@verbaly/mcp?logo=npm&color=cb3837" alt="npm version" /></a>
  <img src="https://img.shields.io/node/v/@verbaly/mcp?logo=nodedotjs&logoColor=white&color=5fa04e" alt="supported Node.js versions" />
  <a href="https://scorecard.dev/viewer/?uri=github.com/verbaly-i18n/verbaly"><img src="https://api.scorecard.dev/projects/github.com/verbaly-i18n/verbaly/badge" alt="OpenSSF Scorecard" /></a>
  <a href="https://www.npmjs.com/package/@verbaly/mcp#provenance"><img src="https://img.shields.io/badge/provenance-SLSA%20v1-3fb950?logo=npm" alt="published with npm provenance" /></a>
  <a href="https://github.com/verbaly-i18n/verbaly/blob/develop/LICENSE"><img src="https://img.shields.io/npm/l/@verbaly/mcp?color=blue" alt="MIT" /></a>
  <a href="https://glama.ai/mcp/servers/verbaly-i18n/verbaly"><img src="https://glama.ai/mcp/servers/verbaly-i18n/verbaly/badges/score.svg" alt="verbaly MCP server on Glama" /></a>
</p>

---

Your coding agent (Claude Code, Cursor, or any MCP client) gets first-class access to the Verbaly cycle: it can diagnose the setup, wrap hardcoded text in an existing codebase, extract new messages, read the coverage, list exactly what is missing and machine-translate the gaps, all against your real `verbaly.config` and catalogs. No shell parsing, no guessed file paths.

Every tool answers with **structured output** as well as text, so an agent reads numbers and lists instead of parsing a sentence that may be worded differently next release.

## 🚀 Install

```bash
claude mcp add verbaly -- npx -y @verbaly/mcp
```

Codex takes the same line (`codex mcp add verbaly -- npx -y @verbaly/mcp`), and VS Code asks for the command in **MCP: Add Server**. Any other client reads this entry from its own config, like `.cursor/mcp.json` or `.gemini/settings.json`:

```json
{
  "mcpServers": {
    "verbaly": { "command": "npx", "args": ["-y", "@verbaly/mcp"] }
  }
}
```

In Claude Code, one plugin brings the server and the skill together:

```bash
claude plugin marketplace add verbaly-i18n/verbaly
```

```bash
claude plugin install verbaly@verbaly
```

Gemini CLI takes the same pair as an extension: `gemini extensions install https://github.com/verbaly-i18n/verbaly`. Both also bring the [Agent Skill](https://github.com/verbaly-i18n/verbaly/blob/develop/skills/verbaly/SKILL.md), the rules that keep the cycle safe.

The server reads the project from its working directory; pass `--root <path>` (or the per-tool `root` argument) to point elsewhere.

## 🧩 In Claude's plugin directory

<a href="https://claude.ai/customize/plugins/id/26ebebec-4feb-4be7-9844-4714f81036e3%40anthropic-plugin-directory?via=directory"><img src="https://img.shields.io/badge/Claude_plugin_directory-listed-3fb950?logo=claude&logoColor=white" alt="Listed in Claude's plugin directory" /></a>

Verbaly is in Claude's plugin directory: [add it to Claude](https://claude.ai/customize/plugins/id/26ebebec-4feb-4be7-9844-4714f81036e3%40anthropic-plugin-directory?via=directory) and it knows the whole cycle, in Claude Code, Cowork and the Claude apps. That plugin is the [Agent Skill](https://github.com/verbaly-i18n/verbaly/blob/develop/skills/verbaly/SKILL.md), with the rules of the cycle: this server is what runs it, so add both.

## 🧰 Tools

| Tool                   | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `verbaly_init`         | Create the config and the catalogs, detect the bundler or meta-framework and connect Verbaly to its config. It installs nothing: the first of `next` is the command to run. Writes files, keeps what is already there, and writes `pt-BR` for a `pt_BR` it was given. An `AGENTS.md` or `CLAUDE.md` at the root gets a short section on the cycle, once.                                                                                                                                                                                                       |
| `verbaly_doctor`       | Diagnose the whole setup: config, catalogs, plugin, types, unreadable files, orphan keys, every gate failure. Start here. Read-only.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `verbaly_wrap`         | Find hardcoded text in JSX/TSX and wrap it so the compiler can extract it. This is how an existing codebase is onboarded.                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `verbaly_extract`      | Scan sources, add new messages to the catalogs, refresh the generated types. `dryRun` previews; `prune` drops dead keys and their drafts, and waits while any file does not parse. Names, with file and line, everything `verbaly extract` prints: files it could not read, keys written with two texts, `t` used under another name, source texts the code wrote over (with the text they had), translations that followed their text to another key (`moved`), values a translator would see as `{_0}`, texts it can never take out and values that are JSX. |
| `verbaly_status`       | Coverage per locale: total messages, translated counts, drafts awaiting review, the ones an agent approved, translations written for an older source text. A state file it cannot read is reported in `stateProblem`, never as a failed call. Read-only.                                                                                                                                                                                                                                                                                                       |
| `verbaly_missing`      | Missing translations, unknown keys, keys with two texts and broken translations (the same gate `verbaly check` runs in CI), plus what never fails it: keys only a translation has, a catalog that contradicts the code, outdated translations. Every path is relative to the project, as in `verbaly_extract`. `locales` picks languages, and a long list comes a page at a time (`limit`, `offset`) with how long it is in `totals`. Read-only.                                                                                                               |
| `verbaly_translate`    | Fill missing entries with the configured provider (default: Claude). Output is saved as drafts awaiting human review.                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `verbaly_write_drafts` | Save translations the agent wrote itself. Each one is checked like a provider's (params, tags and plural cases must survive) against the text that ships, the one `verbaly_missing` reads, written only for keys the source has, marked as a draft and stamped for that text, so a source that changes later shows it as outdated. `overwrite` rewrites an outdated one, `rejected` says what each refused one lost, and `approve` saves and approves in one step where the config lets an agent.                                                              |
| `verbaly_drafts`       | Every machine translation still waiting for review, each with its source text, what the machine wrote and what looks doubtful in it, a page at a time. Read-only.                                                                                                                                                                                                                                                                                                                                                                                              |
| `verbaly_approve`      | Approve what waits in a language, or only the texts it names, word for word, where the config says `review: 'agent'`; anywhere else it is refused. The doubtful ones are the agent's to decide, and it says which it approved over a doubt; one that cannot render is never approved. Every approval is recorded as an agent's.                                                                                                                                                                                                                                |

**A person approves, unless your project says an agent does.** What an agent writes lands as a draft, through `verbaly_write_drafts`, without anyone editing a catalog or `verbaly.lock` by hand. `verbaly_drafts` shows each one next to its source, and a person accepts them where they are looking at the text: `verbaly review --approve`, or [Studio](https://www.npmjs.com/package/@verbaly/studio). Ask your agent to open Studio and it runs `verbaly studio`, which opens in your browser and keeps its key from the agent. `verbaly_approve` answers with a refusal and the line it would need.

**To let the agent finish on its own**, ask it to approve, or add `review: 'agent'` to `verbaly.config` yourself. It is one line everyone on the project sees, and a client that asks before it uses a new tool, as Claude Code does, asks about this one by its name. From then on the agent saves and approves in one step, with `approve` in `verbaly_write_drafts`, and `verbaly_approve` approves what was already waiting: all of it, or the texts it names with the words it read, so one that changed meanwhile is not approved. The doubtful ones are its decision too: it approves what holds, writes again what does not, and tells you which it approved over a doubt. One that cannot render is never approved. `verbaly.lock` records each approval as an agent's: `verbaly_status` counts them apart in `approvedByAgent`, Studio shows them as texts no person has read, and taking the line out sends them back to wait for one.

## 📖 Resources

Reading the project is an address, not a call, so these cost no tool invocation:

| Resource                     | What it holds                                                                                                                                                 |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `verbaly://config`           | Source locale, every locale, the catalog directory, where the language lives in the url and who approves (`review`). Read it first.                           |
| `verbaly://catalog/{locale}` | Every message of one locale, flattened the way the runtime reads it, with the text your code ships where the code owns it. An empty value means untranslated. |

**The tools show the texts that need work, and the catalog shows them all.** `verbaly_missing` and `verbaly_drafts` bring the text of what they list. To know what a screen says, or to find a message by its words, read the catalog.

`verbaly_translate` never loses work it already paid for: a batch the provider does not answer is retried, and if it still fails it comes back in `failed` with its keys while everything else is written. Retrying asks only for what is left. It never loses a person's work either: a message someone wrote on disk while the provider was working is left as written and comes back in `kept`. When a save brings `verbaly.lock` into being, `verbaly_translate` and `verbaly_write_drafts` say so in `lock`, as `verbaly_extract` does, so the agent can tell its user to commit the file.

## 📚 Docs

Full guide: [verbaly.dev/docs/guide/agents](https://verbaly.dev/docs/guide/agents)

## License

[MIT](https://github.com/verbaly-i18n/verbaly/blob/develop/LICENSE) © Aron Soto
