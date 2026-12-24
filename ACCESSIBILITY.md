# Accessibility

Verbaly puts your text on the page in every language, so it shapes how your app reaches people who use a screen reader, the keyboard alone, or a language written from right to left. This file says what Verbaly takes care of, what we know is still missing, and how to tell us about a barrier.

## What Verbaly takes care of in your app

- **The language of the page.** A screen reader picks its voice and pronunciation from `<html lang>`, and the browser picks the reading direction from `<html dir>`. When your app switches language in the browser, Verbaly updates both. On the server, `@verbaly/sveltekit` and `@verbaly/nuxt` write them into the page for you, and where you write `<html>` yourself, as in Next.js, the integration's README shows the one line, with `localeDirection` for the direction.
- **Text that people never see.** `alt`, `title`, `placeholder` and `aria-label` are text too. In JSX and TSX, `verbaly wrap` offers to wrap them along with the visible text, and once they are messages, `verbaly check` reports a missing translation of them like any other.
- **Text with bold, links or line breaks.** It stays real HTML: `strong`, `em`, `code`, `br` and a short list of others, and a link is a real `<a>` with the address your code gave it. Assistive technology reads a link as a link and emphasis as emphasis. A tag outside that list becomes plain text, never markup.
- **Where a keyboard user is on the page.** When `bindDom` starts on a page that already shows the right text, as a server render or `verbaly render` leaves it, it writes nothing, so a link inside a message keeps the focus someone tabbed onto before the script ran. Text is rewritten only where it changes, as when the language does.
- **What the tools print.** Every ✓, ✗ or ⚠ the `verbaly` command prints sits next to words that say the same thing, and color only repeats them. There is no color in a file, in a pipe or with `NO_COLOR` set, and the colors are the ones of your terminal's theme.

## Verbaly Studio

Studio (`@verbaly/studio`) is a page on your own machine for reviewing translations.

- **The keyboard is enough.** Ctrl+K (⌘K on a Mac) opens the search, and the arrow keys and Enter pick a result. In a list, the arrow keys walk the texts and Enter opens one. On Home, the marks of a language are one stop: the arrow keys walk its areas, each with its name and how many texts it holds, and Enter opens the one that needs the most. A plural is one field for each number, and its label says the numbers. While you edit, Enter saves and Escape leaves. When you read one by one, Enter says a text is good, E edits it, the right arrow skips it and Escape closes. A dialog gives the focus back to what opened it.
- **Each text is marked with its language**, so a screen reader can change its voice and Arabic or Hebrew is laid out from right to left.
- **What changed is said in words too.** Changes strikes the old words and marks the new ones, and a screen reader gets both texts whole, one after the other.
- **Every state has a word and a shape**, next to its color. Text has a contrast of at least 4.5:1 in the light and the dark theme, and Studio follows the theme of your system until you choose one.
- **Nothing you can undo goes away by itself.** With reduced motion on, nothing moves.

## The website

[verbaly.dev](https://verbaly.dev) is checked against WCAG 2.2 level AA whenever its interface changes. That is our target, not a claim of conformance.

## Known limitations

- **Studio has not been tested with a screen reader yet.** Until it is, some of its controls may be announced poorly or not at all.
- **No formal evaluation.** Nobody has evaluated any part of Verbaly against WCAG with a stated scope and method, so we make no claim of conformance.

## Reporting a barrier

Open an issue with the [accessibility report](https://github.com/verbaly-i18n/verbaly/issues/new?template=accessibility.yml) form. Tell us what you were trying to do and what happened. If you like, add the browser, the operating system and any assistive technology you use. You never need to send screenshots or recordings, and you never need to tell us about a disability.

If the barrier also lets someone run code or reach data they should not, report it privately as described in [SECURITY.md](./SECURITY.md).

## What happens next

Verbaly is looked after by two maintainers. We reply to an accessibility report within a week, label it `accessibility`, and keep the issue updated until it is fixed or we explain why it is not. When there is a workaround, we say it in the issue, and we ask you to confirm the fix once it lands.

## For contributors

- A change to how a page gets its language keeps `<html lang>` and `<html dir>` in step with it. The tests in `packages/core` pin both.
- A change to Studio's interface works with the keyboard alone.
- A message that a person reads carries its meaning in words: a symbol or a color never says something on its own.

## This statement

The maintainers keep this file current. It was last reviewed on 2026-12-20. Suggestions are welcome as an issue or a pull request.
