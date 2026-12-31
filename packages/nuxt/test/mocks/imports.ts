import { shallowRef, type Ref } from 'vue';

export const headInputs: unknown[] = [];
const states = new Map<string, Ref<unknown>>();
let runtimePublic: Record<string, unknown> = {};
interface AppConfig {
  baseURL?: string;
  buildAssetsDir?: string;
  cdnURL?: string;
}
let runtimeApp: AppConfig = {};
let requestUrl = new URL('http://localhost/');

// what Nuxt's two routers share, the one of pages and the one of an app without them
interface To {
  path: string;
  fullPath: string;
}
type Guard = (to: To, from: To, failure?: unknown) => unknown;
let middleware: Guard[] = [];
let resolving: Guard[] = [];
let arrived: Guard[] = [];

let refused: unknown;
export const pushed: string[] = [];

// the next push ends in this failure, as a guard that returns false makes it
export function refuseNext(failure: unknown): void {
  refused = failure;
}

export function useRouter() {
  return {
    push: async (address: string) => {
      pushed.push(address);
      const failure = refused;
      refused = undefined;
      await navigate(address, failure);
      return failure;
    },
    beforeResolve: (guard: Guard) => resolving.push(guard),
    afterEach: (guard: Guard) => arrived.push(guard),
  };
}

export function addRouteMiddleware(guard: Guard, options: { global: boolean }): void {
  if (options.global) middleware.push(guard);
}

export function navigateTo(to: string, options: { redirectCode: number }): unknown {
  return { to, ...options };
}

// one navigation, in the order a router runs it: where a middleware sends it, or nothing
export async function navigate(address: string, failure?: unknown): Promise<unknown> {
  const to = { path: new URL(address, 'http://localhost').pathname, fullPath: address };
  for (const guard of middleware) {
    const sent = await guard(to, to);
    if (sent !== undefined) return sent;
  }
  for (const guard of resolving) await guard(to, to);
  for (const guard of arrived) await guard(to, to, failure);
}

export function resetNuxtMock(publicConfig: Record<string, unknown> = {}): void {
  states.clear();
  headInputs.length = 0;
  runtimePublic = publicConfig;
  runtimeApp = {};
  requestUrl = new URL('http://localhost/');
  middleware = [];
  resolving = [];
  arrived = [];
  pushed.length = 0;
}

export function setRequestUrl(path: string, baseURL?: string): void {
  requestUrl = new URL(path, 'http://localhost');
  runtimeApp = baseURL === undefined ? {} : { baseURL };
}

export function setAppConfig(app: AppConfig): void {
  runtimeApp = app;
}

// simulates a value already hydrated from the SSR payload
export function seedState(key: string, value: unknown): void {
  states.set(key, shallowRef(value));
}

export function defineNuxtPlugin<T>(plugin: T): T {
  return plugin;
}

export function useState<T>(key: string, init?: () => T): Ref<T> {
  let state = states.get(key);
  if (!state) {
    state = shallowRef(init ? init() : undefined);
    states.set(key, state);
  }
  return state as Ref<T>;
}

export function useRuntimeConfig(): {
  public: Record<string, unknown>;
  app?: AppConfig;
} {
  return { public: runtimePublic, app: runtimeApp };
}

export function useRequestURL(): URL {
  return requestUrl;
}

export function useHead(input: Record<string, unknown>): void {
  headInputs.push(input);
}
