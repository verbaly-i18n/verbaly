'use client';

import { useRouter } from 'next/navigation';
import {
  createElement,
  useEffect,
  useMemo,
  useState,
  type ReactElement,
  type ReactNode,
} from 'react';
import { VerbalyProvider as ReactVerbalyProvider, useVerbaly } from '@verbaly/react';
import { switchLocale, type SwitchLocaleOptions, type Verbaly } from 'verbaly';
import {
  createInstance,
  locales,
  requestOptions,
  routing,
  sourceLocale,
  trailingSlash,
} from 'virtual:verbaly';
import type { VerbalyProviderProps as SerializableProps } from './server';

export { Trans, useLocale, useT, useVerbaly } from '@verbaly/react';

// the serializable props getVerbalyProps() produces, plus the client-side children
export interface VerbalyProviderProps extends SerializableProps {
  children?: ReactNode;
}

type AppRouter = ReturnType<typeof useRouter>;
type Switch = (locale: string, options?: SwitchLocaleOptions) => Promise<void>;

// the core's switch in the project's own routing, with the app router as the navigation
function switchInNext(instance: Verbaly, router?: AppRouter): Switch {
  return async (locale, options) => {
    // the project's routing unless told otherwise: under a [locale] segment the url must change
    const settings: SwitchLocaleOptions = {
      cookie: requestOptions?.cookie,
      routing,
      supported: locales,
      sourceLocale,
      trailingSlash,
      // a full load would throw away the react tree the app router exists to keep
      navigate: router && ((path) => router.push(path)),
      ...options,
    };
    await switchLocale(instance, locale, settings);
    // a navigation already re-renders the tree, and with no cookie the server would undo the choice
    const inPlace = (settings.routing ?? 'no-prefix') === 'no-prefix';
    if (inPlace && settings.cookie !== false) router?.refresh();
  };
}

// undefined in a component test or under pages/, where next/navigation throws
function useAppRouter(): AppRouter | undefined {
  try {
    return useRouter();
  } catch {
    return undefined;
  }
}

export function VerbalyProvider(props: VerbalyProviderProps): ReactElement {
  // getVerbalyProps omits them for the source locale, so messages here were passed on purpose
  const [instance] = useState(() => {
    // the server already sent this catalog: marked as arrived, so the chunk is not fetched again
    const created = createInstance({
      locale: props.locale,
      partial: props.messages ? [props.locale] : undefined,
    });
    if (props.messages) created.addMessages(props.locale, props.messages);
    return created;
  });

  // what useLocale and verbaly/app's switchLocale run here: the Server Components follow too
  const router = useAppRouter();
  useEffect(() => {
    Object.assign(instance, { [Symbol.for('verbaly.switch')]: switchInNext(instance, router) });
  }, [instance, router]);

  // server changed the locale out-of-band (cookie edit + refresh): follow it
  useEffect(() => {
    if (props.locale === instance.locale) return;
    if (props.messages) {
      instance.addMessages(props.locale, props.messages, { partial: true });
      instance.setLocale(props.locale);
    } else {
      void instance.loadLocale(props.locale).then(() => instance.setLocale(props.locale));
    }
  }, [props.locale, props.messages, instance]);

  return createElement(ReactVerbalyProvider, { instance }, props.children);
}

// the same switch as useLocale's setter, for a control that waits for it or passes options
export function useSwitchLocale(): Switch {
  const instance = useVerbaly();
  const router = useRouter();
  return useMemo(() => switchInNext(instance, router), [instance, router]);
}
