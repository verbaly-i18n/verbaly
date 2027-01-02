import * as React from 'react';
import type { Locale, Translate, Verbaly } from 'verbaly';
import { getRequestLocale, getT, getVerbaly } from './server';

// what @verbaly/next/client is on the server: a component with no directive renders on both sides
export { Trans, useSwitchLocale, VerbalyProvider } from './use-client';
export type { VerbalyProviderProps } from './use-client';

// one promise per request, so a component that reads it again does not wait again
const perRequest = <T>(read: () => Promise<T>): (() => Promise<T>) =>
  (React as { cache?: <F>(fn: F) => F }).cache?.(read) ?? read;
const requestT = perRequest(() => getT());
const requestVerbaly = perRequest(getVerbaly);
const requestLocale = perRequest(getRequestLocale);

export function useT(): Translate {
  return React.use(requestT());
}

export function useVerbaly(): Verbaly {
  return React.use(requestVerbaly());
}

export function useLocale(): [Locale, (locale: string) => void] {
  return [React.use(requestLocale()), changeOnServer];
}

// a handler never runs here, so only a call while rendering can reach it
function changeOnServer(): never {
  throw new Error(
    "[verbaly] useLocale() changes the language in the browser: add 'use client' to the component that calls its setter",
  );
}
