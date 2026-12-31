import { getContext, onDestroy, setContext } from 'svelte';
import type { Readable, Writable } from 'svelte/store';
import {
  appInstance,
  chooseLocale,
  putOnPage,
  type DictionaryInput,
  type Params,
  type TFunction,
  type Verbaly,
} from 'verbaly';

const KEY = {};

export function provideVerbaly<D extends DictionaryInput>(instance: Verbaly<D>): Verbaly<D> {
  if (typeof document !== 'undefined' && !getContext(KEY)) onDestroy(putOnPage(instance));
  setContext(KEY, instance);
  return instance;
}

// a parent's wins; without one, a browser or a test reads the app's own instance
export function useVerbaly<D extends DictionaryInput = DictionaryInput>(): Verbaly<D> {
  const instance =
    getContext<Verbaly<D> | undefined>(KEY) ?? (appInstance() as Verbaly<D> | undefined);
  if (!instance) {
    throw new Error(
      '[verbaly] useVerbaly requires provideVerbaly(...) in a parent: on a server, or before verbaly/app loads',
    );
  }
  return instance;
}

// store factories: also usable without context (app-level singleton)
export function tStore<D extends DictionaryInput>(instance: Verbaly<D>): Readable<Verbaly<D>['t']> {
  return {
    subscribe(run) {
      run(instance.t);
      return instance.subscribe(() => run(instance.t));
    },
  };
}

export function localeStore(instance: Verbaly): Writable<string> {
  const set = (locale: string): void => chooseLocale(instance, locale);
  return {
    subscribe(run) {
      run(instance.locale);
      return instance.subscribe(() => run(instance.locale));
    },
    set,
    update: (fn) => set(fn(instance.locale)),
  };
}

// typed by the project's catalog once verbaly.d.ts exists, by a dictionary when one is named
export function useT<D extends DictionaryInput = DictionaryInput>(): Readable<Verbaly<D>['t']> {
  return tStore(useVerbaly<D>());
}

export function useLocale(): Writable<string> {
  return localeStore(useVerbaly());
}

export type { Params, TFunction, Verbaly };
