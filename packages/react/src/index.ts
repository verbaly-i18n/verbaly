import {
  createContext,
  createElement,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from 'react';
import {
  persistLocale,
  type DictionaryInput,
  type Params,
  type TFunction,
  type Verbaly,
} from 'verbaly';
import { renderTrans, type TransProps } from './render';

export type { TransOptions, TransProps } from './render';

const VerbalyContext = createContext<Verbaly | null>(null);

// what verbaly/app registers in a browser; a server holds one instance per request instead
const APP_INSTANCE = Symbol.for('verbaly.app');

function appInstance(): Verbaly | null {
  if (typeof document === 'undefined') return null;
  return ((globalThis as Record<symbol, unknown>)[APP_INSTANCE] as Verbaly | undefined) ?? null;
}

// the instances this page renders with, the first one first: verbaly/app's switchLocale reads it
const PAGE = Symbol.for('verbaly.page');

function putOnPage(instance: unknown): () => void {
  const page = globalThis as Record<symbol, unknown[] | undefined>;
  const shown = (page[PAGE] ??= []);
  shown.push(instance);
  // one entry: a dialog in an app of its own can share the instance of the page
  return () => {
    const at = shown.indexOf(instance);
    if (at >= 0) shown.splice(at, 1);
  };
}

export interface VerbalyProviderProps<D extends DictionaryInput> {
  instance: Verbaly<D>;
  children?: ReactNode;
}

export function VerbalyProvider<D extends DictionaryInput>(
  props: VerbalyProviderProps<D>,
): ReactElement {
  const instance = props.instance as unknown as Verbaly;
  const nested = useContext(VerbalyContext) !== null;
  useEffect(() => (nested ? undefined : putOnPage(instance)), [nested, instance]);
  return createElement(VerbalyContext.Provider, { value: instance }, props.children);
}

// a provider wins; without one, a browser or a test reads the app's own, as react-i18next does
export function useVerbaly<D extends DictionaryInput = DictionaryInput>(): Verbaly<D> {
  const instance = useContext(VerbalyContext) ?? appInstance();
  if (!instance) {
    throw new Error(
      '[verbaly] useVerbaly requires a <VerbalyProvider>: on a server, or before verbaly/app loads',
    );
  }
  return instance as unknown as Verbaly<D>;
}

// typed by the project's catalog once verbaly.d.ts exists, by a dictionary when one is named
export function useT<D extends DictionaryInput = DictionaryInput>(): Verbaly<D>['t'] {
  const instance = useVerbaly<D>();
  const version = useVersion(instance);
  // a new t per locale or catalog: a memo or an effect keyed on t would keep the old language
  return useMemo(() => bound(instance.t), [instance, version]);
}

function bound<T extends Pick<TFunction, 'id'>>(t: T): T {
  const call = t as unknown as (...args: unknown[]) => string;
  const fresh = ((...args: unknown[]) => call(...args)) as unknown as T;
  fresh.id = t.id;
  return fresh;
}

export function useLocale(): [string, (locale: string) => void] {
  const instance = useVerbaly();
  useVersion(instance);
  const set = useMemo(() => (locale: string) => choose(instance, locale), [instance]);
  return [instance.locale, set];
}

// how the app changes language, put on its instances by verbaly/app or by the framework
const SWITCH = Symbol.for('verbaly.switch');

type Switch = (locale: string, options: { now: true }) => unknown;

// at once, so the last write wins; the page follows: <html lang>, dir and the stored choice
function choose(instance: Verbaly, locale: string): void {
  const run = (instance as unknown as Record<symbol, Switch | undefined>)[SWITCH];
  if (run) {
    void run(locale, { now: true });
    return;
  }
  instance.setLocale(locale);
  persistLocale(locale);
}

function useVersion<D extends DictionaryInput>(instance: Verbaly<D>): number {
  return useSyncExternalStore(
    instance.subscribe,
    () => instance.version,
    () => instance.version,
  );
}

// translated message + element interpolation
export function Trans(props: TransProps): ReactElement {
  const ctx = useContext(VerbalyContext);
  const instance = props.instance ?? ctx ?? appInstance();
  if (!instance) {
    throw new Error('[verbaly] <Trans> requires an instance prop or a <VerbalyProvider>');
  }
  useVersion(instance);
  return renderTrans(instance, props);
}

export type { Params, TFunction, Verbaly };
