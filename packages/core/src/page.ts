import { persistLocale } from './locale';
import type { Verbaly } from './types';

// what the adapters share with verbaly/app through the page: each symbol is the contract
const APP = Symbol.for('verbaly.app');
const PAGE = Symbol.for('verbaly.page');
const SWITCH = Symbol.for('verbaly.switch');

type Shared = Record<symbol, unknown>;
type Switch = (locale: string, options: { now: true }) => unknown;

// what verbaly/app registers in a browser; a server holds one instance per request instead
export function appInstance(): Verbaly | undefined {
  if (typeof document === 'undefined') return undefined;
  return (globalThis as Shared)[APP] as Verbaly | undefined;
}

// the instances this page renders with, the first one first: verbaly/app's switchLocale reads it
export function putOnPage(instance: unknown): () => void {
  const shown = ((globalThis as Shared)[PAGE] ??= []) as unknown[];
  shown.push(instance);
  // one entry: a dialog in an app of its own can share the instance of the page
  return () => {
    const at = shown.indexOf(instance);
    if (at >= 0) shown.splice(at, 1);
  };
}

// at once, so the last write wins; the page follows: <html lang>, dir and the stored choice
export function chooseLocale(instance: Verbaly, locale: string): void {
  // how the app changes language, put on its instances by verbaly/app or by the framework
  const run = (instance as unknown as Record<symbol, Switch | undefined>)[SWITCH];
  if (run) {
    void run(locale, { now: true });
    return;
  }
  instance.setLocale(locale);
  persistLocale(locale);
}
