import {
  computed,
  defineComponent,
  Fragment,
  h,
  inject,
  onScopeDispose,
  shallowRef,
  type App,
  type InjectionKey,
  type PropType,
  type ShallowRef,
  type VNodeChild,
  type WritableComputedRef,
} from 'vue';
import {
  normalizeLink,
  parseTags,
  persistLocale,
  RICH_TAGS,
  VOID_TAGS,
  type DictionaryInput,
  type Params,
  type RichLink,
  type TagNode,
  type TFunction,
  type Verbaly,
} from 'verbaly';

const KEY: InjectionKey<Verbaly> = Symbol('verbaly');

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

export interface VerbalyPlugin {
  install(app: App): void;
}

export function verbalyPlugin<D extends DictionaryInput>(instance: Verbaly<D>): VerbalyPlugin {
  return {
    install(app) {
      app.provide(KEY, instance as unknown as Verbaly);
      if (typeof document === 'undefined') return;
      const leave = putOnPage(instance);
      // app.onUnmount came with Vue 3.5, and 3.4 is supported
      const { unmount } = app;
      app.unmount = () => {
        leave();
        unmount();
      };
    },
  };
}

// what verbaly/app registers in a browser; a server holds one instance per request instead
const APP_INSTANCE = Symbol.for('verbaly.app');

function appInstance(): Verbaly | null {
  if (typeof document === 'undefined') return null;
  return ((globalThis as Record<symbol, unknown>)[APP_INSTANCE] as Verbaly | undefined) ?? null;
}

// the plugin wins; without it, a browser or a test reads the app's own instance
export function useVerbaly<D extends DictionaryInput = DictionaryInput>(): Verbaly<D> {
  const instance = inject(KEY, null) ?? appInstance();
  if (!instance) {
    throw new Error(
      '[verbaly] useVerbaly requires app.use(verbalyPlugin(...)): on a server, or before verbaly/app loads',
    );
  }
  return instance as unknown as Verbaly<D>;
}

// typed by the project's catalog once verbaly.d.ts exists, by a dictionary when one is named
export function useT<D extends DictionaryInput = DictionaryInput>(): Verbaly<D>['t'] {
  const instance = useVerbaly<D>();
  const version = trackVersion(instance);
  const t = (first: unknown, ...rest: unknown[]): string => {
    void version.value;
    return (instance.t as unknown as (...args: unknown[]) => string)(first, ...rest);
  };
  // the reactive wrapper must keep t's full surface: t.id has to work on it as on the instance's
  (t as unknown as Pick<TFunction, 'id'>).id = instance.t.id;
  return t as unknown as Verbaly<D>['t'];
}

export function useLocale(): WritableComputedRef<string> {
  const instance = useVerbaly();
  const version = trackVersion(instance);
  return computed({
    get: () => {
      void version.value;
      return instance.locale;
    },
    set: (locale: string) => choose(instance, locale),
  });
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

function trackVersion<D extends DictionaryInput>(instance: Verbaly<D>): ShallowRef<number> {
  const version = shallowRef(instance.version);
  // a server renders once and Vue never closes its scopes: the shared instance would keep them all
  if (typeof document === 'undefined') return version;
  onScopeDispose(
    instance.subscribe(() => {
      version.value = instance.version;
    }),
  );
  return version;
}

const VOID = new Set(VOID_TAGS);

export type TransComponents = Record<string, (children: VNodeChild[]) => VNodeChild>;

// translated message + element interpolation
export const Trans = defineComponent({
  name: 'Trans',
  props: {
    id: { type: String, required: true },
    values: { type: Object as PropType<Params>, default: undefined },
    instance: { type: Object as PropType<Verbaly>, default: undefined },
    components: { type: Object as PropType<TransComponents>, default: () => ({}) },
    richTags: { type: Array as PropType<string[]>, default: undefined },
    links: { type: Object as PropType<Record<string, RichLink>>, default: () => ({}) },
  },
  setup(props) {
    const instance = props.instance ?? useVerbaly();
    const version = trackVersion(instance);
    return () => {
      void version.value;
      const text = (instance.t as unknown as (id: string, values?: Params) => string)(
        props.id,
        props.values,
      );
      return h(
        Fragment,
        toNodes(
          parseTags(text),
          props.components,
          props.links,
          new Set(props.richTags ?? RICH_TAGS),
        ),
      );
    };
  },
});

// own entries only: a tag named constructor in a message must never find the one on Object
function own<T>(map: Record<string, T>, name: string): T | undefined {
  return Object.prototype.hasOwnProperty.call(map, name) ? map[name] : undefined;
}

function toNodes(
  nodes: TagNode[],
  components: TransComponents,
  links: Record<string, RichLink>,
  richTags: Set<string>,
): VNodeChild[] {
  return nodes.map((node) => {
    if (typeof node === 'string') return node;
    const children = toNodes(node.children, components, links, richTags);
    const fn = own(components, node.name);
    if (fn) return fn(children);
    const link = own(links, node.name);
    if (link !== undefined) {
      return h('a', normalizeLink(link), children);
    }
    if (richTags.has(node.name)) {
      return h(node.name, null, VOID.has(node.name) ? undefined : children);
    }
    return children;
  });
}

export type { Params, TFunction, Verbaly };
