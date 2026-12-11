# Frameworks, languages and the server

Part of the Verbaly skill: the rules in `SKILL.md` hold here too.

## Framework wiring (one-liners)

| Stack      | Setup                                                       |
| ---------- | ----------------------------------------------------------- |
| Vite SPA   | `verbaly()` from `@verbaly/vite` in `vite.config`           |
| React      | `@verbaly/react`: `VerbalyProvider` + `useT()` + `<Trans>`  |
| Vue        | `@verbaly/vue`: `verbalyPlugin` + `useT()` + `<Trans>`      |
| Svelte 5   | `@verbaly/svelte`: context + `$t` store + `<Trans>`         |
| SvelteKit  | `verbalyHandle` from `@verbaly/sveltekit` in `hooks.server` |
| Nuxt       | `modules: ['@verbaly/nuxt']`                                |
| Next.js    | `withVerbaly` from `@verbaly/next` + `/server` + `/client`  |
| Astro      | `verbaly()` from `@verbaly/astro` in `astro.config`         |
| Plain HTML | `bindDom` + `data-verbaly` attributes                       |

## Languages, routing and the server

- **`routing` says where the language lives in the URL** and is normally not written at all: a project with a `render` section is `'prefix-except-source'`, one without is `'no-prefix'`, and `'prefix-all'` exists for when no language is the default. **To switch languages, call `switchLocale` from `verbaly/app`**, never assemble it by hand: it is bound to the project and does the right thing in either mode (navigate, or swap in place), remembers the choice in both the cookie and storage, and sets `<html lang>`/`<html dir>`. Pass `{ navigate }` to use your framework's router. In SvelteKit and Nuxt the page renders with an instance of its own, so pass it: `const verbaly = useVerbaly()` while the component sets up, then `switchLocale('es', { instance: verbaly })`; Next has `useSwitchLocale()`. `localePath` and `localeFromPath` come from there too.
- **On a server, the URL decides the language when it carries one, and the cookie is not consulted.** Pass `routing` to the integration so it can: `verbalyHandle({ locales, routing })` in SvelteKit (plus `verbalyReroute` in `hooks.ts`, so one route tree serves every language), nothing to write in Nuxt, and for Next an `app/[locale]/` root layout, which Verbaly reads by itself on Next 16.3 and later (`next/root-params`, in every page and inside `'use cache'`). **On Next 15 up to 16.2, call `setRequestLocale(locale)` from `@verbaly/next/server` in every layout and every page of that tree**: Next can render a page without its layout, and a page with no declared locale reads the cookie instead of the url, which also makes the route dynamic. **An `app/[locale]/` tree is the one Next setup where `routing` must be written**: set `routing: 'prefix-all'` in `verbaly.config`, because the inferred `'no-prefix'` leaves `getAlternates` empty and `useSwitchLocale` swapping in place (and `setRequestLocale` warns once about exactly that). With it written, `useSwitchLocale()` navigates to the same page in the new language with no options. In Astro's own i18n routing, build the instance with `await createRequestInstance(Astro.currentLocale ?? sourceLocale)`.
- **Next with `cacheComponents` (on in `create-next-app`)**: a root layout that negotiates the language from the cookie reads the request, so it exports `export const instant = false`, or the build fails at prerender; the `[locale]` setup above stays static and needs nothing. Where there is no request at all (an OG image, a sitemap, an email), call `getT({ locale: 'es' })`, which never reads one. Rich text in a Server Component is `<Trans>` from `@verbaly/next/server`.
- **In the browser the provider is optional.** With no `VerbalyProvider` (or Vue plugin, or `provideVerbaly`) above it, `useT()` reads the instance `verbaly/app` creates, so a component test needs no wrapper. The Vite plugin and `@verbaly/unplugin` load `verbaly/app` wherever an adapter is imported, so nothing has to import it by hand. On a server it is required, since every request has its own instance.
