import { readTree } from './flatten';
import { autoFormat, formatNodes, usable, type Formats } from './format';
import { dateTimeFormat } from './intl';
import { narrowLocales } from './locale';
import { parse } from './parse';
import { warnOnce } from './warn';
import type {
  AddMessagesOptions,
  DictionaryInput,
  Formatter,
  LocaleLoader,
  MessageTree,
  Params,
  TFunction,
  Verbaly,
  VerbalyOptions,
} from './types';

// a binding asks here after a miss, which needs no method on the public type
export const chasers = new WeakMap<object, (key: string) => Promise<unknown>>();

// no prototype, so a name like toString is a miss; setPrototypeOf keeps them fast objects
export function table<T>(...from: (Record<string, T> | undefined)[]): Record<string, T> {
  return Object.assign(Object.setPrototypeOf({}, null), ...from);
}

// what verbaly/app runs on in a browser: formats is a table with what the project's messages use
export function createRuntime<const D extends DictionaryInput = DictionaryInput>(
  options: VerbalyOptions<D>,
  formats: Formats,
): Verbaly<D> {
  const dict = table<Record<string, string>>();
  const listeners = new Set<() => void>();
  const formatters = table<Formatter>(options.formatters);
  const loaders = table<LocaleLoader>(options.loaders);
  // a page carrying its own slice must not also fetch the catalog it already has enough of
  const partial = new Set(options.partial);
  const loaded = new Set(partial);
  const inFlight = new Map<string, Promise<void>>();
  const fallbacks = [options.fallback ?? []].flat();

  let { timeZone } = options;
  // asked once here: a zone that throws in every date would leave each of them as raw text
  try {
    // only for a zone somebody set: the first date object of a page blocks it for up to 50 ms
    if (timeZone) dateTimeFormat('en', timeZone, () => ({ timeZone }));
  } catch {
    // never the value: it can come from a cookie, and what was said is kept
    warnOnce("timeZone is not a zone like America/Lima, so dates use the device's");
    timeZone = undefined;
  }

  let locale = options.locale ?? detectLocale();
  let version = 0;
  let chainCache: string[] | null = null;

  for (const [loc, tree] of Object.entries(options.messages ?? {})) dict[loc] = readTree(tree);

  // what lookup reads for a locale: each of its tags, then the fallbacks
  function chainOf(target: string): string[] {
    return [...new Set([...narrowLocales(target), ...fallbacks])];
  }

  function chain(): string[] {
    return (chainCache ??= chainOf(locale));
  }

  function lookup(key: string): { from: string; source: string } | undefined {
    for (const loc of chain()) {
      const source = dict[loc]?.[key];
      // '' = untranslated (extract scaffolds it) → keep falling back
      if (source) return { from: loc, source };
    }
    return undefined;
  }

  // text is what the code says, written into the call by a build: the last fallback there is
  function translate(key: string, params?: Params, text?: unknown): string {
    const hit =
      lookup(key) ??
      // keys.map(t) hands the whole list as the third argument
      (typeof text === 'string'
        ? { from: fallbacks.slice(-1)[0] ?? locale, source: text }
        : undefined);
    let value: string;
    if (hit) {
      // a fallback hides a short slice: the source catalog answers for a key the page never got
      if (partial.size > 0) completePartial(key, hit.from);
      value = formatNodes(parse(hit.source, options.icu), {
        locale,
        params,
        formatters,
        formats,
        key,
        timeZone,
      });
    } else {
      const replacement = options.onMissing?.(key, locale);
      value = typeof replacement === 'string' ? replacement : key;
      const at = locale;
      const report = (found?: unknown): unknown =>
        found || warnOnce(`missing key "${key}" (${at})`);
      // a slice's catalog may hold it: each is asked in turn, and only none of them is a miss
      const found = partial.size > 0 ? chase(key) : undefined;
      if (!options.onMissing) void (found ? found.then(report) : report());
    }
    options.onResolve?.({
      key,
      locale,
      value,
      status: !hit ? 'miss' : hit.from === locale ? 'hit' : 'fallback',
      from: hit?.from,
    });
    return value;
  }

  function tagged(strings: TemplateStringsArray, ...values: unknown[]): string {
    const place = { locale, formats, timeZone };
    let out = strings[0] ?? '';
    for (let i = 0; i < strings.length - 1; i++) {
      out += autoFormat(usable(values[i]), place) + (strings[i + 1] ?? '');
    }
    return out;
  }

  function notify(): void {
    version += 1;
    for (const fn of listeners) fn();
  }

  autoLoad(locale);

  // named and not a list: most calls carry a key, and reading past the end of a list costs them
  const t = ((first: unknown, one: unknown, two: unknown, ...rest: unknown[]): string => {
    // only a template has raw: a list of keys is no template
    if (Array.isArray(first) && 'raw' in first) {
      return tagged(first as unknown as TemplateStringsArray, one, two, ...rest);
    }
    return translate(first as string, one as Params | undefined, two);
  }) as TFunction<D>;

  t.id = () => tagged;

  // fire and forget: the UI re-renders when it lands, and a failure reports instead of rejecting
  function autoLoad(target: string): Promise<void> {
    return loadLocale(target).catch(() => {});
  }

  function settle(loc: string): Promise<void> {
    return loadOne(loc).catch(() => {
      warnOnce(`failed to load catalog for "${loc}"`);
    });
  }

  // the slice lacked it: fetch the full one, once, unless a language before it already answered
  function completePartial(key: string, from?: string): Promise<void> | undefined {
    for (const candidate of chain()) {
      if (candidate === from) return;
      if (!partial.has(candidate)) continue;
      // '' is an answer: the slice carried the key and this locale simply has no message for it
      if (dict[candidate]?.[key] !== undefined) return;
      partial.delete(candidate);
      loaded.delete(candidate);
      return autoLoad(candidate);
    }
  }

  // after a miss: the catalog of each slice the chain still has, in turn, until one holds the key
  function chase(key: string): Promise<unknown> {
    // one another miss already sent for counts too: it is the same catalog on its way
    const next = lookup(key)
      ? undefined
      : (completePartial(key) ??
        chain()
          .map((loc) => inFlight.get(loc))
          .find(Boolean));
    const again = (): Promise<unknown> => chase(key);
    return next ? next.then(again, again) : Promise.resolve(lookup(key));
  }

  // the tag asked for keeps its reject; a base or fallback fills gaps and never blocks the switch
  function loadLocale(target: string): Promise<void> {
    return Promise.all([loadOne(target), ...chainOf(target).map(settle)]).then(() => {});
  }

  function loadOne(loc: string): Promise<void> {
    const loader = loaders[loc];
    if (!loader || loaded.has(loc)) return Promise.resolve();
    if (inFlight.has(loc)) return inFlight.get(loc)!;
    const load = loader()
      .then((mod) => {
        loaded.add(loc);
        inFlight.delete(loc);
        addMessages(loc, (typeof mod.default === 'object' ? mod.default : mod) as MessageTree);
      })
      .catch((error: unknown) => {
        inFlight.delete(loc);
        throw error;
      });
    inFlight.set(loc, load);
    return load;
  }

  function addMessages(loc: string, messages: MessageTree, opts?: AddMessagesOptions): void {
    // a slice is not the catalog, so the locale stays incomplete and never demotes a loaded one
    if (opts?.partial && !loaded.has(loc) && !inFlight.has(loc)) {
      partial.add(loc);
      loaded.add(loc);
    }
    // a spread would hand the merge Object.prototype back, and toString would answer as a message
    const flat = readTree(messages);
    // the first catalog of a language is taken as it is: nothing here writes into one
    dict[loc] = dict[loc] ? Object.assign(Object.create(null), dict[loc], flat) : flat;
    notify();
  }

  const self: Verbaly<D> = {
    get locale() {
      return locale;
    },
    get locales() {
      return Object.keys({ ...dict, ...loaders });
    },
    get version() {
      return version;
    },
    // the generic is still open in here, so the conditional type cannot pick a side yet
    t: t as Verbaly<D>['t'],
    setLocale(next: string) {
      autoLoad(next);
      if (next === locale) return;
      locale = next;
      chainCache = null;
      notify();
    },
    loadLocale,
    addMessages,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    has: (key) => !!lookup(key),
    inspect: lookup,
  };
  chasers.set(self, chase);
  return self;
}

function detectLocale(): string {
  // gate on document, not navigator: Node 21+ exposes a global navigator (OS locale)
  return (
    (typeof document !== 'undefined' && typeof navigator !== 'undefined' && navigator.language) ||
    'en'
  );
}
