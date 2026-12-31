<p align="center">
  <br />
  <img src="https://raw.githubusercontent.com/verbaly-i18n/verbaly/develop/assets/lockup-npm.svg" alt="Verbaly" height="64" />
</p>

<p align="center"><em>SvelteKit SSR integration for Verbaly: per-request locale negotiation and flash-free hydration.</em></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@verbaly/sveltekit"><img src="https://img.shields.io/npm/v/@verbaly/sveltekit?logo=npm&color=cb3837" alt="npm version" /></a>
  <a href="https://verbaly.dev/docs/frameworks/svelte#sveltekit"><img src="https://img.shields.io/badge/SvelteKit-2A1A14?style=flat&logo=svelte&logoColor=FF3E00" alt="SvelteKit" /></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/verbaly-i18n/verbaly"><img src="https://api.scorecard.dev/projects/github.com/verbaly-i18n/verbaly/badge" alt="OpenSSF Scorecard" /></a>
  <a href="https://www.npmjs.com/package/@verbaly/sveltekit#provenance"><img src="https://img.shields.io/badge/provenance-SLSA%20v1-3fb950?logo=npm" alt="published with npm provenance" /></a>
  <a href="https://github.com/verbaly-i18n/verbaly/blob/develop/LICENSE"><img src="https://img.shields.io/npm/l/@verbaly/sveltekit?color=blue" alt="MIT" /></a>
</p>

---

Server-rendered pages arrive already translated in the visitor's language (the address first when your URLs carry it, then the cookie, then `Accept-Language`, then your fallback) and the client hydrates with the **same locale and the same catalog**, so there's no flash of untranslated text and no hydration mismatch. Each request gets its **own instance**: no locale leaking between concurrent users. In a build, the page also names the file of its language next to your scripts, so the browser has it when hydration starts.

## 🚀 Install

```bash
npx @verbaly/compiler init --locales es   # the languages you translate to
```

That one command installs the packages, writes `verbaly.config` and does every step of "Wire it up" below, except the ones for URLs that carry the language (3b). What it cannot read for sure it leaves as it is, and it tells you the line to add. By hand it is:

```bash
pnpm add verbaly @verbaly/sveltekit @verbaly/svelte @verbaly/vite
pnpm add -D @verbaly/compiler   # the verbaly command: init, extract, check
npx verbaly init
```

`init` writes `verbaly.config.ts` and your source catalog. List your languages there (`locales: ['en', 'es']`): the build, `verbaly extract` and `verbaly check` all read them.

## ⚡ Wire it up

**1. Vite plugin** (extraction + the `verbaly/app` module):

```ts
// vite.config.ts
import { sveltekit } from '@sveltejs/kit/vite';
import verbaly from '@verbaly/vite';

export default { plugins: [verbaly(), sveltekit()] };
```

**2. The lang placeholder** in `src/app.html`:

```html
<html lang="%verbaly.lang%" dir="%verbaly.dir%"></html>
```

**3. Server hook**: resolves the locale per request:

```ts
// src/hooks.server.ts
import { verbalyHandle } from '@verbaly/sveltekit';
import { locales, routing } from 'verbaly/app';

export const handle = verbalyHandle({ locales, routing });
```

```ts
// src/app.d.ts
declare namespace App {
  interface Locals {
    verbalyLocale: string;
  }
}
```

Passing `routing` is what makes the address decide the language: on `/es/docs` the answer is Spanish
whatever the visitor's cookie says. Leave it out and the cookie and browser decide, which is the
right answer only when your URLs carry no language.

**3b. If your URLs carry the language**, add the universal hook so one route tree serves them all:

```ts
// src/hooks.ts
import { verbalyReroute } from '@verbaly/sveltekit';
import { locales } from 'verbaly/app';

export const reroute = verbalyReroute({ locales });
```

`/es/docs` is then served by your `/docs` route, so you never duplicate route folders per language.
It goes in `hooks.ts`, not `hooks.server.ts`: client-side navigation needs it too.

With `prefix-all`, `verbalyHandle` also opens the front door: a visitor who asks for `/` goes to
their language (a 307 to `/en` or `/es`).

A link to another language opens its page with no reload, once the layout of step 5 follows the
address:

```svelte
<a href={localePath('es', { path: page.url.pathname })}>Español</a>
```

`localePath` comes from `verbaly/app`, and `page` from `$app/state`.

**4. Hand the locale to the client**:

```ts
// src/routes/+layout.server.ts
export const load = ({ locals }) => ({ locale: locals.verbalyLocale });
```

**5. One instance per render, catalog awaited**: the no-FOUC guarantee, in one call:

```ts
// src/routes/+layout.ts
import { createRequestInstance } from 'verbaly/app';

export const load = async ({ data }) => ({
  ...data,
  verbaly: await createRequestInstance(data.locale), // catalog ready BEFORE render
});
```

(`createInstance(options)` remains available when you need custom options.)

```svelte
<!-- src/routes/+layout.svelte -->
<script>
  import { provideVerbaly } from '@verbaly/svelte';

  let { data, children } = $props();
  // the instance is the one this render loaded: reading it once is the point
  // svelte-ignore state_referenced_locally
  provideVerbaly(data.verbaly);
</script>

{@render children()}
```

If your URLs carry the language, add the line that makes the page follow the address, so a link to
`/es` reads in Spanish. Without it the address changes and the text stays as it was:

```svelte
<!-- src/routes/+layout.svelte -->
<script>
  import { onNavigate } from '$app/navigation';
  import { provideVerbaly } from '@verbaly/svelte';
  import { verbalyNavigate } from '@verbaly/sveltekit';
  import { locales, routing } from 'verbaly/app';

  let { data, children } = $props();
  // svelte-ignore state_referenced_locally
  provideVerbaly(data.verbaly);
  onNavigate(verbalyNavigate({ locales, routing }));
</script>

{@render children()}
```

**6. Switching languages**: write to `useLocale()`. With a prefix in your URLs it goes to the same page in the other language; without one it switches this page. Either way it saves the choice in the cookie the server hook reads:

```svelte
<script>
  import { useLocale } from '@verbaly/svelte';

  const locale = useLocale();
</script>

<select bind:value={$locale}>
  <option value="en">English</option>
  <option value="es">Español</option>
</select>
```

`switchLocale('es')` from `verbaly/app` does the same in a button, and tells you when it is done.

## 📖 API

| Export                                                            | What it does                                                                                                                                                                                     |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `verbalyHandle({ locales, routing?, base?, fallback?, cookie? })` | SvelteKit `handle` hook: resolves the request locale (URL → cookie → `Accept-Language` → fallback), sets `event.locals.verbalyLocale`, fills `%verbaly.lang%` and `%verbaly.dir%` in `app.html`. |
| `verbalyReroute({ locales, base? })`                              | Universal `reroute` hook for `hooks.ts`: `/es/docs` routes as `/docs`, so one route tree serves every language.                                                                                  |
| `verbalyNavigate({ locales, routing, base?, fallback? })`         | For `onNavigate` in the root layout: a link to another language loads its texts first and switches with the page, with no reload.                                                                |
| `switchLocale(instance, locale, options?)`                        | The core's switch, which knows nothing of your project: pass `routing`, `supported` and `sourceLocale` yourself, or use the one from `verbaly/app` above, which already has them.                |
| `LOCALE_COOKIE`                                                   | Default cookie name (`verbaly-locale`), shared with core's `localStorage` key.                                                                                                                   |

- **`routing` decides whether the URL is consulted.** With `prefix-except-source`, a prefixed URL is the answer and an unprefixed one means your source language, so a saved choice can never translate your source tree. Without `routing`, only the cookie and the header are read.
- `cookie: false` disables cookie reading/writing (pure `Accept-Language`).
- No dependency on `@sveltejs/kit`: the hook is typed structurally and stays compatible with SvelteKit 2 and 3.

## 📚 Docs

Full guide: [verbaly.dev/docs/frameworks/svelte#sveltekit](https://verbaly.dev/docs/frameworks/svelte#sveltekit)

## License

[MIT](https://github.com/verbaly-i18n/verbaly/blob/develop/LICENSE) © Aron Soto
