<p align="center">
  <br />
  <img src="https://raw.githubusercontent.com/verbaly-i18n/verbaly/develop/assets/lockup-npm.svg" alt="Verbaly" height="64" />
</p>

<p align="center"><em>Nuxt integration for Verbaly: zero-config module with per-request locale negotiation and flash-free hydration.</em></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@verbaly/nuxt"><img src="https://img.shields.io/npm/v/@verbaly/nuxt?logo=npm&color=cb3837" alt="npm version" /></a>
  <a href="https://verbaly.dev/docs/frameworks/vue#nuxt"><img src="https://img.shields.io/badge/Nuxt-0B1E1A?style=flat&logo=nuxt&logoColor=00DC82" alt="Nuxt" /></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/verbaly-i18n/verbaly"><img src="https://api.scorecard.dev/projects/github.com/verbaly-i18n/verbaly/badge" alt="OpenSSF Scorecard" /></a>
  <a href="https://www.npmjs.com/package/@verbaly/nuxt#provenance"><img src="https://img.shields.io/badge/provenance-SLSA%20v1-3fb950?logo=npm" alt="published with npm provenance" /></a>
  <a href="https://github.com/verbaly-i18n/verbaly/blob/develop/LICENSE"><img src="https://img.shields.io/npm/l/@verbaly/nuxt?color=blue" alt="MIT" /></a>
</p>

---

Server-rendered pages arrive already translated in the visitor's language (the address first when your URLs carry it, then the cookie, then `Accept-Language`, then your fallback) and the client hydrates with the **same locale and the same catalog**, so there's no flash of untranslated text and no hydration mismatch. Each request gets its **own instance**: no locale leaking between concurrent users. In a build, the page also names the file of its language next to your scripts, so the browser has it when hydration starts.

One line in `nuxt.config` wires everything: the Vite plugin (live extraction + the `verbaly/app` module), the per-request negotiation and `<html lang>`/`<html dir>`.

## 🚀 Install

```bash
npx @verbaly/compiler init --locales es   # the languages you translate to
```

That one command installs the packages, adds the module to your `nuxt.config` and writes `verbaly.config`. What it cannot read for sure it leaves as it is, and it tells you the line to add. By hand it is:

```bash
pnpm add verbaly @verbaly/nuxt @verbaly/vue
pnpm add -D @verbaly/compiler   # the verbaly command: init, extract, check
```

## ⚡ Wire it up

**1. The module**, the whole setup:

```ts
// nuxt.config.ts
export default defineNuxtConfig({
  modules: ['@verbaly/nuxt'],
});
```

Locales live in your `verbaly.config` (created by `npx verbaly init`), or inline:

```ts
modules: [['@verbaly/nuxt', { locales: ['en', 'es', 'pt'] }]],
```

**2. Write text**, with nothing to import:

```vue
<script setup>
const t = useT();
</script>

<template>
  <h1>{{ t('x7Ka9q2f') }}</h1>
</template>
```

`useT()` is typed by your catalog: the types go to `.nuxt/verbaly.d.ts`, where Nuxt links them, and `npx verbaly extract` writes that same file. A key no catalog has fails `nuxi typecheck`.

**3. Switching languages**: write to `useLocale()`. With a prefix in your URLs it goes to the same page in the other language; without one it switches this page. Either way it saves the choice in the cookie the server reads:

```vue
<script setup>
const locale = useLocale();
</script>

<template>
  <select v-model="locale">
    <option value="en">English</option>
    <option value="es">Español</option>
  </select>
</template>
```

`switchLocale('es')` does the same in a button, and tells you when it is done.

**4. If your URLs carry the language**, set the mode in `verbaly.config` and write each page once. The module answers it in every language:

```ts
// verbaly.config.ts
export default { locales: ['en', 'es'], routing: 'prefix-except-source' };
```

`app/pages/about.vue` is then both `/about` and `/es/about`, and a link to another language is a normal one. It opens the page already in that language, with no reload:

```vue
<script setup>
const route = useRoute();
</script>

<template>
  <NuxtLink :to="localePath('es', { path: route.path })">Español</NuxtLink>
</template>
```

That's it. The module resolves the locale per request (URL → cookie → `Accept-Language` → fallback), awaits the catalog **before** render, installs the Vue plugin, and keeps `<html lang>` and `<html dir>` in sync.

## 📖 Options

Via the `verbaly` key in `nuxt.config` or inline module options (fully typed in `nuxt.config.ts`: autocomplete and typo checking). Every [`@verbaly/vite`](https://www.npmjs.com/package/@verbaly/vite) option passes through, plus:

| Option     | What it does                                                                                            |
| ---------- | ------------------------------------------------------------------------------------------------------- |
| `cookie`   | Cookie read/written for the user's choice (default `verbaly-locale`); `false` = `Accept-Language` only. |
| `fallback` | Locale when nothing matches (defaults to the source locale).                                            |

- **The module auto-imports** `useT`, `useLocale`, `useVerbaly`, `localePath`, `switchLocale` and `<Trans>`. A composable or a component of yours with one of those names wins, and `imports: { autoImport: false }` in `nuxt.config` turns them off with the rest: then `useT` and `useLocale` come from `@verbaly/vue`, and the others from `verbaly/app`.
- **When your URLs carry the language, the address decides it** and the cookie is not consulted: on `/es/docs` a visitor gets Spanish whatever they picked before, and on an unprefixed page they get your source language. That follows your `routing` setting; nothing to configure here.
- With `prefix-all`, `/` sends each visitor to their language (a 307 to `/en` or `/es`), and `nuxi generate` writes it as a redirect to your fallback.
- The page of a language has a route name of its own: `about` is `/about`, and `about___es` is `/es/about`. An app that already has its own language folder (`pages/[[locale]]/`) keeps its routes as they are, and so does an address it already answers.
- Your `routeRules` cover each language too: a rule on `/admin/**` also holds on `/es/admin/**`. A middleware of your own that compares `to.path` or `to.name` has to count the language: `stripLocalePath({ supported: locales, path: to.path })` from `verbaly` gives the address without it.
- No dependency on `nuxt` or `@nuxt/kit`: the module is typed structurally; the only moving parts are core primitives (`resolveRequestLocale`) and the generated `createRequestInstance`.
- `nuxi generate` writes every page in every language when your URLs carry it.

## 📚 Docs

Full guide: [verbaly.dev/docs/frameworks/vue#nuxt](https://verbaly.dev/docs/frameworks/vue#nuxt)

## License

[MIT](https://github.com/verbaly-i18n/verbaly/blob/develop/LICENSE) © Aron Soto
