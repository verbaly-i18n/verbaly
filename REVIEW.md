# Review instructions

What a review of this repository looks for. [AGENTS.md](AGENTS.md) holds the rules every change keeps; this file says which mistakes matter most, and which are already known.

## Important

A finding is Important when a user of Verbaly would lose work, read the wrong text, or have to change code that works:

- A translation is lost, overwritten, or marked as approved when nobody approved it. A catalog or `verbaly.lock` is left half written.
- A page shows the wrong language or the wrong value, or falls back without a warning.
- A generated key changes, or a key in use stops being extracted: the next `--prune` deletes its translations.
- Code that builds and renders today stops building, or needs a flag or a cast to keep working.
- Text or a key from a catalog reaches code, markup or a prototype without passing its guard.

Everything else is a Nit, style and naming included. Report five Nits at most.

## Ask of every change

- **What does a file that mixes both cases get?** Two components, two i18n libraries or two languages in one file are where an answer taken per file goes wrong.
- **Who else reads this?** The other packages, their READMEs and `skills/verbaly/` use the same functions and repeat the same sentences.
- **Is the remedy true every time the warning shows?** A message that tells people what to do has to be right for each case that reaches it.
- **Does it hold on Windows, Linux and macOS?** Paths, links, file watchers and busy files behave differently on each.
- **Does the test fail without the fix?** And does it clean up the folder, the URL or the global it touched?

## Evidence

A claim about behavior names the file, the line, and an input that shows it. When the same mistake can be in other places, list them all.

## Skip

- What CI already checks: formatting, lint, types, the core's size and the public surface.
- `pnpm-lock.yaml`, `dist/`, and changelog entries already published.
- `SKILL.md` and `references/` under `plugins/verbaly/`, which a test holds equal to `skills/verbaly/`: report it once, on the original.

## Known and accepted

Each of these was weighed and left as it is. Report one only if the change makes it worse.

- A plural with an offset that gets a value that is not a number shows `NaN` and warns. The types ask for a number.
- A parameter named like a member of `Object.prototype`, left out by plain JavaScript, shows the function. The types ask for it.
- A variant can keep a space at its edge when the block inside it is empty.
- On Linux, the watcher also follows a `node_modules` nested inside a watched folder.
- When the project folder is a link, the build report names files by their real path.
- Outside Nuxt and Next.js, the setter of `useLocale` saves under the default storage key.
- With `@verbaly/unplugin`, the source catalog is not loaded on demand, as it is with the Vite plugin.
- `@verbaly/next` and `@verbaly/astro` keep a few small copies of compiler code, so the compiler exports no more than it has to.
- `@verbaly/studio` builds its panel with Svelte 5.61, because 5.62 marks two forms the panel uses as deprecated.
