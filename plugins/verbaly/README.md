# Verbaly for Claude

This plugin is the Verbaly Agent Skill. It teaches Claude the i18n cycle of a project that uses [Verbaly](https://github.com/verbaly-i18n/verbaly): you write the text in your code, the compiler extracts it, `verbaly check` says what is missing or broken, and a translation a machine writes stays a draft until a person approves it. The skill also carries the rules that are easy to get wrong from the outside: keys are never invented by hand, `""` in a translation file means untranslated, and placeholders and tags survive a translation word for word.

## What it runs

The plugin itself runs nothing. It only carries instructions (`SKILL.md` and the pages in `references/` it links): it starts no server, installs no package and sends nothing anywhere.

The skill asks Claude to run the `verbaly` command your project already has, as `npx --no-install verbaly`, which never downloads a package. It reads your code and your translation files and writes the translation files, the generated types and `verbaly.lock`, all inside your project. If the command is not installed, Claude asks you before adding it.

**Nothing leaves your machine.** Claude writes the missing translations itself and saves them with a local command (`verbaly import --draft`). They stay drafts until a person approves them.

**One command the skill leaves to you.** Verbaly can also call a translation provider you set up, with your own API key: `verbaly translate` sends it the texts to translate. The skill tells Claude not to run it unless you ask for it by name.

## More for coding agents

The guide for coding agents is at <https://verbaly.dev/docs/guide/agents>.

## License

MIT, like the rest of Verbaly.
