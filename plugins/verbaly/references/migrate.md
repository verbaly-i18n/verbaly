# Coming from another i18n library

Part of the Verbaly skill: the rules in `SKILL.md` hold here too.

Coming from another i18n library, `npx verbaly init` points the config at the catalogs you already have, and `npx verbaly migrate` ports them: it reports first, rewrites `{{name}}` to `{name}`, doubles a brace i18next showed as text, lists what it will not guess, and remembers in `verbaly.lock` which languages it converted, so running it again never converts them twice.

- **Coming from react-i18next**, keep the hook your components already call (a `useTranslate` wrapper can just return `useT()`), replace a key type built from the JSON (`NestedKeyOf`) with `VerbalyKey` from `verbaly/app`, and wait for the first catalog with `setLocale(locale).then(() => render())`: a top-level `await` there splits the bundle into many chunks. While i18next still serves some screens, give it `interpolation: { prefix: '{', suffix: '}' }` so both read the converted catalogs. A `t` or a `Trans` a component still takes from react-i18next, next-i18next, next-translate, ttag or Lingui is left exactly as written, so a project can move one component at a time.
