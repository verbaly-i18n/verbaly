<p align="center">
  <br />
  <img src="https://raw.githubusercontent.com/verbaly-i18n/verbaly/develop/assets/lockup-npm.svg" alt="Verbaly" height="64" />
</p>

<p align="center"><em>A local review server over the translation files already in your repo. No account, no database, no deploy.</em></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@verbaly/studio"><img src="https://img.shields.io/npm/v/@verbaly/studio?logo=npm&color=cb3837" alt="npm version" /></a>
  <img src="https://img.shields.io/node/v/@verbaly/studio?logo=nodedotjs&logoColor=white&color=5fa04e" alt="supported Node.js versions" />
  <a href="https://scorecard.dev/viewer/?uri=github.com/verbaly-i18n/verbaly"><img src="https://api.scorecard.dev/projects/github.com/verbaly-i18n/verbaly/badge" alt="OpenSSF Scorecard" /></a>
  <a href="https://www.npmjs.com/package/@verbaly/studio#provenance"><img src="https://img.shields.io/badge/provenance-SLSA%20v1-3fb950?logo=npm" alt="published with npm provenance" /></a>
  <a href="https://github.com/verbaly-i18n/verbaly/blob/develop/LICENSE"><img src="https://img.shields.io/npm/l/@verbaly/studio?color=blue" alt="MIT" /></a>
</p>

---

Your JSON catalogs are the database and git is the history. Studio is a window onto them, which is
why it cannot fall out of sync with your code: it does not own anything.

> **`verbaly studio` opens a page that answers three questions:** what needs work in each
> language, what changed since your last commit, and whether your project is wired. One button hands
> all of that work to your coding agent, what it writes shows up on its own, and any text is there to
> read or fix when you want to.

> **Studio edits translations. It never edits the source text.** The source lives in your code and
> the key derives from it, so editing it here would be undone by the next `verbaly extract`. A write
> to the source locale is refused, and so is a key the source catalog does not have.

## 🚀 Open it

```bash
npx verbaly studio

#  Verbaly Studio  x.y.z  ready in 324 ms
#
#   → http://127.0.0.1:4747/?t=kQ7pVn2XsL4b
#     opened in your browser
#
#   ✗ es   2 break your site · 1 missing
#   ⚠ de   5 missing · 2 unread
#   ✓ pt and fr are ready
#
#   Ctrl+C to stop
```

That is all there is to set up. If your project does not have this package, the command asks you and
downloads it, and your project stays as it is. To keep it there, next to the one that brings the
`verbaly` command:

```bash
pnpm add -D @verbaly/compiler @verbaly/studio
```

With nothing installed at all, `npx @verbaly/studio` starts the same thing.

It opens your browser when a person starts it at a terminal or asks an agent to, and never in CI,
over SSH or from a script. `BROWSER=none` turns that off for good.

| Flag            | What it does                                                             |
| --------------- | ------------------------------------------------------------------------ |
| `--root <path>` | point at another project instead of the working directory                |
| `--port <n>`    | start somewhere other than 4747; a busy port climbs to the next free one |
| `--no-open`     | leave the browser alone                                                  |
| `--json`        | print the whole state to stdout and exit, no server                      |

`--dir`, `--source` and `--locales` work here as in every other command.

`--json` is the panel without the panel: the same object the interface reads, so it can be piped,
diffed and scripted. Opening the printed url gets you the screen instead.

## 🧭 The three screens

- **Home** says how many texts need work: what breaks your site, what is missing, what was written for
  an older text and what does not match yours. The language with the worst comes first, with one mark
  per text in the order of your app, and a mark opens its text. Where thousands of texts do not fit, a
  mark stands for a few of them and fills up with the ones that wait. With the keyboard, a language's
  marks are one stop: the arrow keys walk its areas, and Enter opens the text that needs the most.
- **What a machine wrote with nothing odd in it is not work.** Home counts it apart, and one button
  marks it all as read, in every language at once.
- **Changes** lists each text that moved since your last commit once, with all its languages beside it
  and the exact words that are different. What your agent approved over a doubt comes first, and you can
  list them by language too. **Put it back** returns one text to the commit, and **Copy the
  commit** gives you the command, your config included when a language was added. Studio never
  commits for you. Your last commits say how many texts each one changed in each language, and
  **See** opens them. In a project with no git, or with no commit yet, it compares with the texts it
  started with.
- **Setup** is `verbaly doctor` in plain words: first the keys your code calls that have no text,
  then what could be better, and what is fine stays folded.

Each language has a list split by what to do: what breaks your site, what is missing, what was
written for an older text, what is worth a look, what nobody has read and what is ready. When a number
or a link does not match, it is underlined in both texts.

**A plural has a line for each number your language tells apart**, so there is no code to break:
`0, 1` and `2, 3, 4…` in Portuguese, three of them and one for fractions in Polish. Under the lines you
read what your visitor will. **Edit as code** opens the message as it is written, and so does a message
with something else inside.

**Read one by one** is there when you want to go through a language: Enter says a text is good, E edits
it, the arrow skips it. Saving a text you left as it was says it is good too. The icon next to your
project's name switches between light and dark.

## 🤝 Next to your coding agent

Studio has no assistant, because you already have one. It looks at your files once a second while its
page is in front, and the two share the work:

- **What your agent writes shows up on its own**, unread, and Studio says so while it arrives.
- **Nobody's text is lost.** If a text changes on disk while you are writing it, Studio shows you the
  other one and asks which stays. It never writes over a text you have not seen.
- **Hand all of it to your agent** copies one request for every language: what is missing, and what is
  wrong with each text that is. You paste it once in Claude Code, Codex, Cursor or the one you use, and
  Studio sends nothing. A language has the same button for its own texts, and adding one works the same
  way.
- **Let your agent approve** copies the request that adds `review: 'agent'` to your config. You give
  that permission once, in a file your team sees. From then on nothing it writes waits for you, every
  approval is signed as the agent's, and Changes shows you what it decided over a doubt.

Your agent saves with the `verbaly_write_drafts` tool of
[`@verbaly/mcp`](https://github.com/verbaly-i18n/verbaly/tree/develop/packages/mcp), or with
`npx verbaly import --draft` when it has no tools. Both leave every text unread until a person reads
it here or, with the permission, until the agent approves it.

**Ask your agent to open Studio** and it opens in your browser. The agent never sees the key in the
address, because what is approved with it counts as read by you.

## 🔒 Security, which is not optional for a server that writes files

Any page open in your browser can talk to a local server, so three defenses ship on by default:

- it binds to `127.0.0.1`, never `0.0.0.0`
- the `Host` header must be `127.0.0.1:<port>` or `localhost:<port>`, which is what stops a DNS rebind
- a 72-bit token is minted per boot, rides in the url the command prints and is compared in constant
  time, and a cross `Origin` is refused even when the token is right

A tab from an earlier start has the key of that start, so it says where to find the new address. The
browser is opened with an address that works once and has no key in it, because other users of the
machine can read the arguments of a command.

Requests are capped at 1 MB, and the absolute path of your project is stripped out of every error
before it reaches the browser. On a non-default port the `Host` check requires it; on port 80 it
accepts the name alone, because that is what a browser sends.

## 🧰 The API

Every route calls the same compiler function the CLI calls, so there is no second implementation to
keep in step. Every answer is JSON, including the errors, which are `{ "error": "[verbaly] …" }`.

| Method and route                | What it does                                                                                                                                                               |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/state`                | the whole project: config, catalogs, origins, status, check, drafts, what an agent approved, triage, problems and whether a provider can run, with the mark it was read at |
| `GET /api/pulse`                | that mark alone, `{ "rev": "…" }`: it moves when a catalog, the lock, the config or your last commit does                                                                  |
| `GET /api/health`               | what `verbaly doctor` reports                                                                                                                                              |
| `GET /api/changes`              | each text that is not the one of your last commit, with both, and the files a commit has to add, your config among them; `since` is `start` in a project with no commit    |
| `GET /api/history`              | the last commits that touched your catalogs, with how many texts each one changed in each language                                                                         |
| `GET /api/history/:sha`         | the texts that commit changed, each with what it said before                                                                                                               |
| `GET /api/commit/:key`          | the commit that last changed that message, or why there is none                                                                                                            |
| `PUT /api/message/:locale/:key` | write a translation **and clear its draft flag**; body `{ "text": "…", "was": "…", "source": "…" }`: the translation you saw, and the source you read next to it           |
| `POST /api/restore`             | put a text back: as `/api/changes` says it was before, or as a write answered in `undo`                                                                                    |
| `POST /api/approve`             | mark drafts as read by a person; body `{ "locale": "es", "keys": ["…"] }`, and the whole locale when `keys` is omitted                                                     |
| `POST /api/keep`                | keep a translation of an older text: `{ "locale": "es", "keys": ["…"] }`; what it answers in `undo` puts it back                                                           |
| `POST /api/extract`             | read your code and add what your catalogs do not have; answers in the request, because it is local and free                                                                |
| `GET /api/translate`            | **the bill**: how many messages and in which languages, without calling the provider                                                                                       |
| `POST /api/translate`           | start the run and get back a job; body `{ "locales": ["es"] }`                                                                                                             |
| `GET /api/job/:id`              | how that run is going, to ask once a second                                                                                                                                |
| `GET /api/job`                  | the run in progress, or `null`; a reloaded page asks this instead of losing the bar                                                                                        |

`GET /api/state` is unpaginated on purpose: the biggest catalog we know is more than 1600 messages, and over
localhost that is instant. Its `problems` array is why nothing Studio reads can take the server
down: a catalog it cannot parse, a `verbaly.lock` it cannot parse, a source file Babel cannot read,
and a `--root` with no catalogs in it are all reported there, by a path relative to your project,
and the rest is served. Studio is what you open to fix those files.

A write runs the same two validations `verbaly check` runs, so a translation that lost a `{param}`,
a tag, or the `other` case of a plural is refused with the reason instead of failing your CI later.
Whitespace is stored as the empty string, because that is what untranslated means everywhere else.

**A write says which text it answers to.** Send the text you read in `was`, and a catalog that holds
another one answers 409 with it in `now`, with nothing written. `approve` and `keep` take `texts`, by
key, for the same reason: a text that changed after you read it is not called read. Without them, the
write goes ahead, which is what a script that owns the file wants.

**And which source it was written for.** Send the source text you read in `source` (in `keep`,
`sources` by key). When your code says another one by then, the save lands and the translation shows
as outdated, and `keep` leaves it alone.

**A write clears the draft flag** because a human wrote it, the same rule `verbaly import` already
applies. Without it you would fix a bad machine translation by hand and `verbaly check --drafts`
would keep failing on your own text.

**A translation of an older text waits for you.** When a source text changes, its translations still
show what the old one said. Home counts them, the list has a part for them, and there are two ways
out: write it again, or say it is still right.

**What you approve here is recorded as read by a person, and what an agent approves is not.** Studio
exists to put the source text and the translation in front of somebody. In a project whose config
says `review: 'agent'`, an agent can approve its own work through `@verbaly/mcp`: those texts stop
waiting for you, Studio lists them apart as approved by an agent, and reading one here makes it
yours. The token is what keeps that true, so treat it as the thing that says a person is here, and
do not paste it into an agent's prompt.

**Translating is the one thing here that spends money, so the panel shows the bill first.** The
plan is its own route, which is why looking at the cost cannot start the spending: it says how
many messages and in which languages, and nothing is called until you say go. The run itself is a
job you ask about rather than a stream you listen to, because `verbaly translate` writes partial
results on purpose and a reload must not lose them. **One run at a time**: two runs over the same
catalogs is a race over the same files.

**Translate with your provider** shows only where a run can work: with a provider of your own in the
config, or with `@anthropic-ai/sdk` installed for the one Verbaly brings.

**What a machine writes stays a draft**, here as everywhere else. The panel does not get to change
that rule, so a finished run leaves you a list to read, not a job marked done.

**A run writes onto the catalog as it is when the run ends.** It takes minutes, and you can keep
fixing messages while it is out: anything you saved in the meantime keeps your text, never becomes
a draft, and the panel says how many it left alone.

**`GET /api/changes` and `GET /api/commit/:key` answer about values, not about lines.** Both compare
parsed catalogs, so adding a key next to another is not a change of the other one. The second walks your catalogs' history
once and remembers, per message, the newest commit where that message's text really differs from its
parent's. `git blame` is the obvious way to ask and it is wrong here: adding a key rewrites the
previous line's comma, so blame blames that commit, which on our own site is 26 messages in every 100. When there is no answer the route says which of the three reasons applies, because "never
committed", "older than the history I read" and "there is no git here" are three different facts.

## 🔎 Triage: which machine translations are worth reading

Adding a language writes hundreds of drafts at once, and reading them one by one is a wall. Walls
are how a safeguard turns into something people route around, so Studio ranks instead of queuing.

`check` already caught the structure, so a lost `{param}` or tag never reaches this: what is left is
meaning, which nothing can measure. These signals do not score a translation, they point at the few
worth a human eye:

| Signal      | What it means                                                                                        |
| ----------- | ---------------------------------------------------------------------------------------------------- |
| `divergent` | the same source text was already rendered two ways by a reviewed locale, so the English is ambiguous |
| `collision` | the fallback when no reviewed locale can tell: one source text came back as two translations here    |
| `echo`      | still identical to the source, while every reviewed locale did translate it                          |
| `digits`    | a number the source has came back changed, ignoring decimal separators and trailing punctuation      |
| `url`       | a URL changed                                                                                        |
| `code`      | the contents of a `<code>` span changed                                                              |

A locale that still carries drafts is never used as the reviewed control, and neither is a blank:
an unfinished translation is not a second opinion.

**A signal asks for a look until somebody reads the text.** After that it stays at hand, among the
ones that are ready, and asks for nothing: "Total" is the right word in more than one language.

**Every signal here was measured against this project's own site before it shipped, and two of them
changed because of what the measurement said.** `digits` was reading the comma after a number as
part of it, and it was flagging a number the translation added where the source had none, which is
what "refresh" becoming "F5" looks like. Those were **10 of 10** of its hits, all correct text, so
both are now excluded. The result is **21 messages** flagged in Spanish and 20 in Portuguese.

## 🧩 From a script

There is nothing to import. `npx verbaly studio --json` prints everything the panel knows and exits, and
the routes above answer while Studio is open. The package exports `runStudio`, which is the command
itself, and nothing else is public.

## License

The panel carries Svelte, under the MIT license, and three typefaces under the SIL Open Font License:
Geist, Outfit and JetBrains Mono. Their licenses travel with them in `dist/ui/licenses`.

[MIT](https://github.com/verbaly-i18n/verbaly/blob/develop/LICENSE) © Aron Soto
