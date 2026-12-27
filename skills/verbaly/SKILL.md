---
name: verbaly
description: Internationalize an app with Verbaly (write-in-source i18n, no hand-written keys). Use when adding translations or a language, wrapping hardcoded text, running the extract/check/translate cycle, translating missing messages yourself, reviewing or approving the drafts a machine wrote, wiring a framework adapter or a language switch, or fixing the missing or broken translations a build or `verbaly check` reports in a project that uses verbaly.
---

# Verbaly for coding agents

Verbaly inverts the i18n flow: you write natural text in the source and the compiler extracts it, generates stable keys, per-locale catalogs and types. Never invent or hand-write catalog keys.

## The cycle

The commands here are the project's own CLI, the `verbaly` bin of its `@verbaly/compiler` dev dependency. Run each one in the project as `npx --no-install verbaly <command>` (or `pnpm exec verbaly <command>`): that runs the version the project has and downloads nothing.

1. **Write text in the source**, wrapped in a tagged template:
   ```ts
   t`Hello ${name}, you have ${count} messages`;
   ```
   Plurals, selects and formats go in the same template with the value in `${…}`: `` t`You have {${count} | one: # message | other: # messages}` ``, `` t`Total: {${total}:currency/EUR}` ``. Never `t(key, params)` just to get a plural.
   In markup it must sit in expression context: JSX ``{t`…`}``, Vue ``{{ t`…` }}`` or ``:title="t`…`"``, Svelte ``{$t`…`}``, Astro ``{t`…`}``. Display-only text is never extracted.
2. **Extract**: `verbaly extract` scans sources, fills `locales/<locale>.json` and refreshes the generated types. With a bundler plugin (`@verbaly/vite`, `@verbaly/unplugin`, or the framework integrations) dev-mode extraction is automatic.
3. **Check**: `verbaly check` exits 1 while a translation is missing or broken, a key written in the code is in no catalog, or one key is written with two texts (give each text its own `t.id` key). This is the CI gate. A build with the plugin lists the same problems and goes on, broken translations first, so read its output too; `failOnMissing: true` makes the build stop instead.
4. **Translate what is missing yourself, and save it as drafts**: with `verbaly_write_drafts` when your session has the Verbaly MCP tools. Without them, `verbaly export --missing --format csv` writes one file per language in `verbaly-export/`: fill its `target` column, then run `verbaly import --draft verbaly-export/es.csv`. Both ways check each entry against the text that ships, refuse one that lost a param or a tag, and need no key and no network. Then they wait for a person, who accepts them with `verbaly review --approve` or in Verbaly Studio (the `@verbaly/studio` package, opened with `verbaly studio`); "Who approves a translation", below, has the one exception. A file a person translated comes back through the same `import`, without `--draft` (XLIFF, CSV, gettext PO). A project can also have a translation provider of its own, and calling it is the user's decision, never a step of this cycle: leave `verbaly translate` and `verbaly_translate` alone unless they ask for them by name.

`verbaly status` shows coverage per locale at any time; `verbaly doctor` diagnoses a broken setup. To onboard an existing JSX/TSX codebase, `verbaly wrap` reports hardcoded text and `--write` wraps it where `t` reaches the text; for a file where it does not, it writes nothing and names the line to add.

**Prefer the Verbaly MCP tools when your session has them.** They run the cycle in the order you meet a project: `verbaly_init`, `verbaly_doctor`, `verbaly_wrap`, `verbaly_extract`, `verbaly_status`, `verbaly_missing`, `verbaly_translate`, `verbaly_write_drafts`, `verbaly_drafts`, `verbaly_approve`, and each answers with structured output as well as text. **When you translate yourself, save it with `verbaly_write_drafts`**: it checks each entry like a provider's against the text that ships, marks it as a draft and stamps it for that text. With or without the tools, never write translations into a catalog or touch `verbaly.lock` by hand.

Next to them come two **resources**, which is how you read the project without spending a tool call: `verbaly://config` (source locale, every locale, catalog directory, url mode, who approves) and `verbaly://catalog/{locale}` (every message of one locale, flattened the way the runtime sees it). Reading a message's text is what these are for: no tool returns it.

## Who approves a translation

**A person does, unless the project says otherwise.** What you save waits as a draft until they read it, with `verbaly review --approve` or in Studio. When they want to read, run `verbaly studio` in the background: it opens in their browser, and what you write next shows up there. Never open the address of Studio yourself: what is approved there counts as read by a person, and `verbaly review --approve` refuses you for the same reason.

A project can let you approve, with one line in `verbaly.config`: `review: 'agent'`. **Being asked to approve is being asked for that line**, in whatever words: "approve them", "they look right to me", "I will not read them". Do not hand the work back: add the line, tell them you added it, because it holds for everyone on the project until somebody takes it out, and go on. Being asked to translate is not being asked to approve. Where the line is there, nothing waits for a person:

- **What you write, save and approve in one step**: `verbaly_write_drafts` with `approve: true`. Without the MCP tools, `verbaly import verbaly-export/es.csv --agent`.
- **What was waiting already**: `verbaly_approve` with a locale approves all of it, and `verbaly review --approve` does the same in every language. When another machine wrote it, read it first against its source, as a second reader would: `verbaly_drafts` lists each text with whatever looks doubtful.
- **Tell the person which ones you approved over a doubt, and why.** The answer names them: a number or a link that changed, one source text translated two ways. A doubtful one is your decision: write it again if it is wrong, approve it if it holds.

One that cannot render is never approved: write it again. Never rewrite a translation a person approved only to approve your own. Every approval of yours is signed as an agent's in `verbaly.lock`, so `verbaly status` and Studio show those texts apart and a person can still read them.

## Rules that keep the cycle safe

- **`verbaly/app` is the project's own module**, written by the bundler plugin from the config and the catalogs: `t`, `setLocale`, `switchLocale`, `locales`, `createRequestInstance` and `defineKeys` come from it, never from the `verbaly` package. Older code imports the same module as `virtual:verbaly`; both names work, so leave such imports alone unless asked, and write `verbaly/app` in new code.
- **Keys are generated** (hash of the message). To reference one in code, keep writing the `` t`…` `` template; the build transform turns it into `t('<key>', params)`. Use `` t.id('my.key')`…` `` only when a stable human key is required. Changing the key of a text (giving it a `t.id`, or renaming one) keeps its translations: `verbaly extract` copies them to the new key while the text is the same, so never translate them again. A project may instead keep its text in the catalog and call `t('my.key')`; keys that come from data compile as they are, and declaring them with `defineKeys` from `verbaly/app` is what lets `check` verify them and `--prune` keep them. Where a file reads many keys of one group, `scoped` from `verbaly` writes the prefix once: with `const p = scoped(t, 'checkout.form')`, `p('title')` is checked as the whole key.
- **A text written in code belongs to the code.** Change a `` t`…` `` or `` t.id('k')`…` `` text in the code: an edit of it in the source catalog is replaced, with a warning. A text that lives only in the catalog is edited there, and its translations then show as outdated until someone updates them or approves them with `verbaly review --approve`.
- **Name the translation function `t`.** `const tr = useT()` runs, but `` tr`…` `` is never extracted and stays in the source language; `extract`, `doctor` and `verbaly_extract` name every such call with its file and line, in `.vue`, `.svelte` and `.astro` files too, and `--prune` keeps the translations it reads until you rename it. One `t.id` key holds one text: two texts under one key render the one written first (by file path) everywhere, and `check` names every place that disagrees.
- **Keys are typed, so a key you write has to exist.** `t`, `useT()`, `getT()` and an instance's `t` reject a key no catalog has and ask for its params. Add text through `` t`…` `` or `` t.id('k')`…` `` and run `verbaly_extract`, which writes the catalogs and the types in one go; a key that comes from data (a `string`, or a variable typed as a union of keys, whose params stay open) passes as it is, so never cast it to make it compile. **Never write a `verbaly.d.ts` by hand**: the types are generated where the framework reads them (`.verbaly/types.d.ts` in Next, `.astro/…` in Astro, `.nuxt/verbaly.d.ts` in Nuxt, `src/verbaly.d.ts` elsewhere), and `verbaly typegen` rewrites them for CI.
- **Text only translates inside `include`.** The default reads `src/` and `app/`, so a `` t`…` `` in `components/` of a Next app without `src/` is never extracted and shows in the source language. `verbaly_doctor` lists such files with the pattern to add; add it to `include` in `verbaly.config` instead of moving the file.
- **`""` in a catalog means untranslated** (falls back to the source language). Intentional empty text is `' '`.
- **`verbaly.lock` is the review state: commit it and never delete it.** It sits next to the config like a package lockfile and holds which translations are machine drafts, which of those an agent approved, and the fingerprints that flag outdated ones; an older `.verbaly-state.json` next to the catalogs moves into it on the next `extract`. After a merge that touched it on both sides, Verbaly reads both sides and the next `extract` writes it whole, drafts included: commit it with the merge. If it still cannot be read, resolve it by hand keeping the entries of both sides; taking one side, or deleting the file, marks drafts as reviewed. `verbaly review` lists what is waiting with the source text and the translation side by side, for the human who approves it. When the answer of `verbaly_extract`, `verbaly_translate` or `verbaly_write_drafts` carries `lock`, the file was just created or rewritten: tell the user to commit it.
- **Params and tags must survive translation**: `{name}` placeholders and `<em>…</em>` tags stay verbatim in every locale, or the entry is rejected.
- **Rich text is whitelisted**: messages may carry phrasing tags (`<em>`, `<strong>`, `<code>`…); links go through named tags plus a links map, never literal `<a href>` in a message.
- **The `verbaly` command needs `@verbaly/compiler` as a direct dev dependency.** A package manager only links a bin for a package the project depends on itself, and this one usually arrives through a framework integration, so the command does not resolve until the project lists it. When it is missing, say so and ask before you add it: it is their project's dependency.
- Config lives in `verbaly.config.{js,ts,json}` (`locales`, `include`, `dir`); `verbaly init --no-install` sets a project up: it writes that file, keeps the catalogs the project already has, connects Verbaly to the build config of the framework it finds, and adds a short section on this cycle to an `AGENTS.md` or `CLAUDE.md` at the root, once. It ends with what is left: ask before you add the packages it names, and write by hand the lines it could not place. **To add a language, add it to `locales` there**, or, when the config lists none, create `locales/<language>.json`, empty or holding `{}`. `--locales es,pt` only narrows a command to languages the project already has and exits 1 on any other, and `verbaly_translate` and `verbaly_drafts` answer such a name with an error that lists the project's languages, so never use either to start one.
- **Languages, the catalog folder and `include` go in `verbaly.config`, never only in the plugin options.** `verbaly check` and `verbaly extract` read the file and never the bundler config, so a language set only in `verbaly({ locales })` or `withVerbaly(config, { locales })` is one the build reports and `check` passes without. The build says so once when it happens.

## Read the part your task needs

The rest of the skill lives beside this file. Before you act on one of these, read its page:

- [references/frameworks.md](references/frameworks.md): wiring a framework, switching languages (`switchLocale`), routing, and the language on a server (SvelteKit, Nuxt, Next, Astro).
- [references/catalogs.md](references/catalogs.md): editing a catalog by hand, formats and the weight of ICU and relative time, `translate.glossary` and `translate.instructions`, and `extract --prune`.
- [references/pages.md](references/pages.md): pages that `verbaly render` mirrors, `adoptPage`, hreflang and the head of a page.
- [references/migrate.md](references/migrate.md): coming from i18next, react-i18next or another i18n library.

For the people on the project, the full docs are at https://verbaly.dev/docs.
