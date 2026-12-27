import { warnOnce } from './warn';

const CACHE_CAP = 200; // dynamic locales/options can't grow unbounded

type Make<T, O> = new (tag?: string, options?: O) => T;

// every Intl object is built once per language and id, which names its options in a few letters
function family<T, O>(name: keyof typeof Intl) {
  const cache = new Map<string, T>();
  // options is asked for only to build one: most calls find theirs, and an object each costs them
  return (locale: string, id = '', options?: () => O | undefined): T => {
    const key = locale + id;
    let hit = cache.get(key);
    if (!hit) {
      const make = (tag?: string): T => new (Intl[name] as unknown as Make<T, O>)(tag, options?.());
      if (cache.size >= CACHE_CAP) cache.delete(cache.keys().next().value as string);
      try {
        hit = make(locale);
      } catch {
        // a bad option throws on every retry, so only a tag Intl cannot read ever reaches the warn
        let tag: string | undefined = locale.replace(/_/g, '-');
        try {
          hit = make(tag);
        } catch {
          hit = make((tag = undefined));
        }
        warnOnce(
          `"${locale}" is not a locale tag, so Intl reads it as ${tag ?? 'its default locale'}`,
        );
      }
      cache.set(key, hit);
    }
    return hit;
  };
}

export const numberFormat = /* #__PURE__ */ family<Intl.NumberFormat, Intl.NumberFormatOptions>(
  'NumberFormat',
);
export const dateTimeFormat = /* #__PURE__ */ family<
  Intl.DateTimeFormat,
  Intl.DateTimeFormatOptions
>('DateTimeFormat');
export const pluralRules = /* #__PURE__ */ family<Intl.PluralRules, Intl.PluralRulesOptions>(
  'PluralRules',
);
export const relativeTimeFormat = /* #__PURE__ */ family<
  Intl.RelativeTimeFormat,
  Intl.RelativeTimeFormatOptions
>('RelativeTimeFormat');
export const listFormat = /* #__PURE__ */ family<Intl.ListFormat, Intl.ListFormatOptions>(
  'ListFormat',
);
export const displayNames = /* #__PURE__ */ family<Intl.DisplayNames, Intl.DisplayNamesOptions>(
  'DisplayNames',
);
