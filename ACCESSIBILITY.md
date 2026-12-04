# Accessibility

Verbaly puts your text on the page in every language, so it shapes how your app reaches people who use a screen reader, the keyboard alone, or a language written from right to left. This file says what Verbaly takes care of, what we know is still missing, and how to tell us about a barrier.

## What Verbaly takes care of in your app

- **The language of the page.** A screen reader picks its voice and pronunciation from `<html lang>`, and the browser picks the reading direction from `<html dir>`. When your app switches language in the browser, Verbaly updates both. On the server, `@verbaly/sveltekit` and `@verbaly/nuxt` write them into the page for you, and where you write `<html>` yourself, as in Next.js, the integration's README shows the one line, with `localeDirection` for the direction.
- **Text that people never see.** `alt`, `title`, `placeholder` and `aria-label` are text too. In JSX and TSX, `verbaly wrap` offers to wrap them along with the visible text, and once they are messages, `verbaly check` reports a missing translation of them like any other.
- **Text with bold, links or line breaks.** It stays real HTML: `strong`, `em`, `code`, `br` and a short list of others, and a link is a real `<a>` with the address your code gave it. Assistive technology reads a link as a link and emphasis as emphasis. A tag outside that list becomes plain text, never markup.
- **Where a keyboard user is on the page.** When `bindDom` starts on a page that already shows the right text, as a server render or `verbaly render` leaves it, it writes nothing, so a link inside a message keeps the focus someone tabbed onto before the script ran. Text is rewritten only where it changes, as when the language does.
- **What the tools print.** The `verbaly` command prints plain text with no color codes, and every ✓, ✗ or ⚠ sits next to words that say the same thing.

## Verbaly Studio

Studio (`@verbaly/studio`) is a page on your own machine for reviewing translations. It works with the keyboard: Ctrl+K (⌘K on a Mac) moves to the search, the arrow keys and Enter pick a result, Enter saves the text you are editing, and Escape leaves it.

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

The maintainers keep this file current. It was last reviewed on 2026-11-29. Suggestions are welcome as an issue or a pull request.
