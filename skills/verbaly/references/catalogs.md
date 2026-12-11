# Catalogs and messages

Part of the Verbaly skill: the rules in `SKILL.md` hold here too.

- **In a catalog written by hand, literal braces are doubled** (`{{` shows `{`). A number param is formatted for the language (`{year}` reads `2,026` in English), so pass `String(year)` for a value that is a label.
- **`extract --prune` waits while any source file does not parse**: such a file may read any key, so pruning then would delete live translations. Fix the file it names first (`verbaly_extract` returns them as `unparsed`), then prune.
- **Two message features are weight the compiler decides for you**: the ICU parser (544 B) and the relative-time formatter (364 B) ship only when a catalog actually uses them. Never hand-wire either. If messages reach the app after the build (a CMS, a fetched catalog) and may use them, set `icu: true` or `relative: true` in the config; otherwise such a message degrades with a warning that names what is missing.
- **Terms that must not be translated go in `translate.glossary`**, never fixed by hand after the fact: `{ Verbaly: 'Verbaly', checkout: { es: 'pago' } }`. Tone and address form go in `translate.instructions`.
