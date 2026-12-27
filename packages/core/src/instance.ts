import { flatten } from './flatten';
import { autoFormat, formatNodes, usable } from './format';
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

export function createVerbaly<const D extends DictionaryInput = DictionaryInput>(
  options: VerbalyOptions<D> = {},
): Verbaly<D> {
  // no prototype, so a name like toString is a miss; setPrototypeOf keeps them fast objects
  const dict: Record<string, Record<string, string>> = Object.setPrototypeOf({}, null);
  const listeners = new Set<() => void>();
  const formatters: Record<string, Formatter> = Object.assign(
    Object.setPrototypeOf({}, null),
    options.formatters,
  );
  const loaders: Record<string, LocaleLoader> = Object.assign(
    Object.setPrototypeOf({}, null),
    options.loaders,
  );
  const loaded = new Set<string>();
  const inFlight = new Map<string, Promise<void>>();
  const fallbacks = options.fallback
    ? Array.isArray(options.fallback)
      ? options.fallback
      : [options.fallback]
    : [];

  let { timeZone } = options;
  // asked once here: a zone that throws in every date would leave each of them as raw text
  try {
    dateTimeFormat('en', timeZone, { timeZone });
  } catch {
    // never the value: it can come from a cookie, and what was said is kept
    warnOnce("timeZone is not a zone like America/Lima, so dates use the device's");
    timeZone = undefined;
  }

  let locale = options.locale ?? detectLocale();
  let version = 0;
  let chainCache: string[] | null = null;

  if (options.messages) {
    for (const [loc, tree] of Object.entries(options.messages)) {
      dict[loc] = flatten(tree);
    }
  }

  // a page carrying its own slice must not also fetch the catalog it already has enough of
  const partial = new Set(options.partial ?? []);
  for (const loc of partial) loaded.add(loc);

  // what lookup reads for a locale: each of its tags, then the fallbacks
  function chainOf(target: string): string[] {
    const result = narrowLocales(target);
    for (const fb of fallbacks) if (!result.includes(fb)) result.push(fb);
    return result;
  }

  function chain(): string[] {
    return (chainCache ??= chainOf(locale));
  }

  function lookup(key: string): { msg: string; from: string } | undefined {
    for (const loc of chain()) {
      const msg = dict[loc]?.[key];
      // '' = untranslated (extract scaffolds it) → keep falling back
      if (msg) return { msg, from: loc };
    }
    return undefined;
  }

  function translate(key: string, params: Params | undefined): string {
    const hit = lookup(key);
    if (hit === undefined) {
      const replacement = options.onMissing?.(key, locale);
      const value = typeof replacement === 'string' ? replacement : key;
      const at = locale;
      const report = (found?: unknown): unknown =>
        found || warnOnce(`missing key "${key}" (${at})`);
      // a slice's catalog may hold it: each is asked in turn, and only none of them is a miss
      const found = partial.size > 0 ? chase(key) : undefined;
      if (!options.onMissing) void (found ? found.then(report) : report());
      options.onResolve?.({ key, locale, value, status: 'miss' });
      return value;
    }
    // a fallback hides a short slice: the source catalog answers for a key the page never got
    if (partial.size > 0 && !partial.has(hit.from)) completePartial(key);
    const value = formatNodes(parse(hit.msg, options.icu), {
      locale,
      params,
      formatters,
      key,
      timeZone,
    });
    options.onResolve?.({
      key,
      locale,
      value,
      status: hit.from === locale ? 'hit' : 'fallback',
      from: hit.from,
    });
    return value;
  }

  function tagged(strings: TemplateStringsArray, values: unknown[]): string {
    let out = strings[0] ?? '';
    for (let i = 0; i < values.length; i++) {
      out += autoFormat(usable(values[i]), locale, { timeZone }) + (strings[i + 1] ?? '');
    }
    return out;
  }

  function notify(): void {
    version += 1;
    for (const fn of listeners) fn();
  }

  autoLoad(locale);

  const t = ((first: unknown, ...rest: unknown[]): string => {
    if (isTemplateStrings(first)) return tagged(first, rest);
    return translate(first as string, rest[0] as Params | undefined);
  }) as TFunction<D>;

  t.id =
    () =>
    (strings: TemplateStringsArray, ...values: unknown[]) =>
      tagged(strings, values);

  // fire and forget: the UI re-renders when it lands, and a failure reports instead of rejecting
  function autoLoad(target: string): Promise<void> {
    return loadLocale(target).catch(() => {});
  }

  function settle(loc: string): Promise<void> {
    return loadOne(loc).catch(() => {
      warnOnce(`failed to load catalog for "${loc}"`);
    });
  }

  // the slice lacked it, so the full catalog is worth fetching: once per locale, then repaint
  function completePartial(key: string): Promise<void> | undefined {
    for (const candidate of chain()) {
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
    const running = inFlight.get(loc);
    if (running) return running;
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
    dict[loc] = Object.assign(Object.create(null), dict[loc], flatten(messages));
    notify();
  }

  const self: Verbaly<D> = {
    get locale() {
      return locale;
    },
    get locales() {
      return [...new Set([...Object.keys(dict), ...Object.keys(loaders)])];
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
    has(key: string) {
      return lookup(key) !== undefined;
    },
    inspect(key: string) {
      const hit = lookup(key);
      return hit ? { from: hit.from, source: hit.msg } : undefined;
    },
  };
  chasers.set(self, chase);
  return self;
}

function isTemplateStrings(value: unknown): value is TemplateStringsArray {
  return Array.isArray(value) && 'raw' in value;
}

function detectLocale(): string {
  // gate on document, not navigator: Node 21+ exposes a global navigator (OS locale)
  return typeof document !== 'undefined' && typeof navigator !== 'undefined' && navigator.language
    ? navigator.language
    : 'en';
}
