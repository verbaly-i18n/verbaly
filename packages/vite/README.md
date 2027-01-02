<p align="center">
  <br />
  <img src="https://raw.githubusercontent.com/verbaly-i18n/verbaly/develop/assets/lockup-npm.svg" alt="Verbaly" height="64" />
</p>

<p align="center"><em>Zero-config Vite plugin for Verbaly: live extraction, codegen and HMR.</em></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@verbaly/vite"><img src="https://img.shields.io/npm/v/@verbaly/vite?logo=npm&color=cb3837" alt="npm version" /></a>
  <a href="https://verbaly.dev/docs/frameworks/vite"><img src="https://img.shields.io/npm/dependency-version/@verbaly/vite/peer/vite?logo=vite&logoColor=646CFF&label=Vite&color=1B1C2E" alt="supported Vite versions" /></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/verbaly-i18n/verbaly"><img src="https://api.scorecard.dev/projects/github.com/verbaly-i18n/verbaly/badge" alt="OpenSSF Scorecard" /></a>
  <a href="https://www.npmjs.com/package/@verbaly/vite#provenance"><img src="https://img.shields.io/badge/provenance-SLSA%20v1-3fb950?logo=npm" alt="published with npm provenance" /></a>
  <a href="https://github.com/verbaly-i18n/verbaly/blob/develop/LICENSE"><img src="https://img.shields.io/npm/l/@verbaly/vite?color=blue" alt="MIT" /></a>
</p>

---

The Vite plugin for [Verbaly](https://github.com/verbaly-i18n/verbaly). Write natural text in your code; on save it extracts stable keys, syncs per-locale JSON catalogs, generates `verbaly/app` (your project's typed module), and tells you in every build what `verbaly check` would fail on.

## 🚀 Install

```bash
npx @verbaly/compiler init --locales es   # the languages you translate to
```

That one command installs the packages, with the adapter of your UI library, adds the plugin to your `vite.config` and writes `verbaly.config`. What it cannot read for sure it leaves as it is, and it tells you the line to add. By hand it is:

```bash
pnpm add verbaly @verbaly/vite
pnpm add -D @verbaly/compiler   # the verbaly command: init, extract, check
npx verbaly init
```

```ts
// vite.config.ts
import verbaly from '@verbaly/vite';

export default {
  plugins: [verbaly()],
};
```

```ts
// verbaly.config.ts, created by npx verbaly init: list your languages, the build and `verbaly check` read them
export default { sourceLocale: 'en', locales: ['en', 'es', 'pt'] };
```

```ts
// anywhere in your app, extracted + typed on save
import { t, setLocale } from 'verbaly/app';
```

- **`verbaly/app` is your project**: the plugin writes it from your config and catalogs, so `locales`, `routing` and a bound `switchLocale` are already there. Its old name, `virtual:verbaly`, still works and is the same module.
- **Live extraction** with debounced catalog writes + HMR, from `.js/.ts/.jsx/.tsx` and `.svelte`/`.vue` files (script and markup). The first write takes the texts of every file in `include`, opened or not, as `extract` does. Every write starts from the files on disk, so a checkout or an `extract` run in another terminal is never undone with an older text, and a catalog saved half-typed is reported in one line while the server keeps running. The terminal says what `next dev` says, once each: a hand edit of a text your code owns, a key with two texts, a `t` under another name, a translation older than its source. To keep the dev server from writing your translation files, pass `liveExtraction: false`: new texts still render from memory, as in a build, and `npx verbaly extract` writes them when you choose.
- **The page keeps its state.** A text you add and a translation someone saves are painted in the open page, with no reload. It reloads when there is no other way: the settings change, the first ICU message or relative time arrives, or nothing on the page listens to the language (a `t` read once, with no adapter and no `bindDom`). On a page that does listen, a text read only once (a module constant, what a server `load` returned) changes on the next reload.
- **Typed keys**: the types go to `src/verbaly.d.ts` (the root when there is no `src/`), the folder the Vite and SvelteKit templates' `tsconfig` includes, so `tsc -b` sees them with nothing to configure. The dev server and every `vite build` write them. A script that checks types before it builds (`tsc -b && vite build`, as the React template does) runs before either, so on a fresh clone run `npx verbaly typegen` first.
- **Each screen downloads its own texts**: a build writes each `` t`…` `` into the code that shows it, so a route you load later brings its texts with it. A text read by its key (`t('settings.save')`, `t.id`) stays in the first load. The other languages load when someone asks for one.
- **A page in another language asks for it from its first line**: `index.html` carries a small script that requests the visitor's language along with your app, instead of once your app has arrived, so nobody reads the source language first. It covers the language saved in the browser and the one in the address. Vite's `build.modulePreload: false` turns it off, and Vite's `html.cspNonce` reaches it. If your server sends a Content-Security-Policy with no nonce, allow it with `'sha256-PFQ/jYS0XqD7Q7F8VN6unimEfZE1hBYlJ9NY7gIp+1s='`, which is the same in every project. Blocked, the page works as it did before.
- **Hooks with no provider**: a file that imports `@verbaly/react`, `@verbaly/vue` or `@verbaly/svelte` also loads `verbaly/app`, so `useT()` finds its instance in a single-page app with no provider, plugin or `provideVerbaly` above it.
- **The language a visitor chose**: `switchLocale` and the adapters' `useLocale` save it in the browser and in a cookie, or go to the page in that language where your URLs carry it, and they and `setLocale` set `<html lang>` and `<html dir>`. A single-page app starts in the language its visitor chose last time, with nothing to write. To follow the browser's language too, or to load the catalog before anything paints, render inside `setLocale(resolveLocale({ supported: locales, path: false })).then(render)`, with `resolveLocale` from `verbaly` and the rest from `verbaly/app`.
- **Build report**: every `vite build` says what `verbaly check` would fail on (broken translations first, then missing ones and keys no catalog has) and goes on, since a text never stops a deploy; `verbaly check` is the gate for CI. `failOnMissing: true` stops the build instead.
- **Files outside `include`**: when your config names its folders, the plugin names once every file outside them that writes a `` t`…` ``, at the start and when you save one, since that text is never extracted and shows in the source language. With no `include`, the whole project is read.

📖 Docs: **https://verbaly.dev/docs/frameworks/vite**

> ⚠️ Early development (`0.x`): API not stable yet.

## License

[MIT](https://github.com/verbaly-i18n/verbaly/blob/develop/LICENSE) © Aron Soto
