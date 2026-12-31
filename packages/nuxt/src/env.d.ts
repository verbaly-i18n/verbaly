// typecheck-only shims: both specifiers resolve in the consumer build, never shipped

declare module '#imports' {
  import type { Ref } from 'vue';
  export function defineNuxtPlugin<T>(plugin: T): T;
  export function useState<T>(key: string, init?: () => T): Ref<T>;
  export function useRuntimeConfig(): {
    public: Record<string, unknown>;
    app?: { baseURL?: string; buildAssetsDir?: string; cdnURL?: string };
  };
  export function useHead(input: Record<string, unknown>): void;
  export function useRequestURL(): URL;
  // structural subset of RouteLocationNormalized
  interface RouteLike {
    path: string;
    fullPath: string;
  }
  export function useRouter(): {
    push(to: string): Promise<unknown>;
    beforeResolve(guard: (to: RouteLike) => Promise<void>): unknown;
    afterEach(guard: (to: RouteLike, from: RouteLike, failure?: unknown) => void): unknown;
  };
  export function addRouteMiddleware(
    guard: (to: RouteLike) => unknown,
    options: { global: true },
  ): void;
  export function navigateTo(to: string, options: { redirectCode: number }): unknown;
}

declare module 'virtual:verbaly' {
  import type { Routing, TrailingSlash, Verbaly } from 'verbaly';
  export const locales: string[];
  export const sourceLocale: string;
  export const routing: Routing;
  export const trailingSlash: TrailingSlash | undefined;
  export function createRequestInstance(locale: string): Promise<Verbaly>;
}

declare module 'verbaly/app' {
  export function localePath(locale: string, options?: { path?: string; base?: string }): string;
  export function switchLocale(locale: string, options?: object): Promise<void>;
}
