// @vitest-environment happy-dom
// client-only app (ssr: false): no ssrContext, no payload: the plugin resolves in the browser
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SwitchLocaleOptions, Verbaly } from 'verbaly';
import plugin from '../src/runtime/plugin';
import { pushed, refuseNext, resetNuxtMock, setRequestUrl } from './mocks/imports';
import { setRouting } from './mocks/virtual-verbaly';

const runPlugin = plugin as unknown as (nuxtApp: unknown) => Promise<void>;

async function run(): Promise<Verbaly> {
  const provided: unknown[] = [];
  const vueApp = {
    use(p: { install(app: never): void }) {
      p.install({ provide: (_key: unknown, value: unknown) => provided.push(value) } as never);
      return vueApp;
    },
  };
  await runPlugin({ vueApp });
  return provided[0] as Verbaly;
}

beforeEach(() => {
  resetNuxtMock();
  for (const pair of document.cookie.split(';')) {
    const name = pair.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=; path=/; max-age=0`;
  }
});

describe('runtime plugin (client-only)', () => {
  it('reads the locale cookie from document.cookie', async () => {
    document.cookie = 'verbaly-locale=pt; path=/'; // path matches the beforeEach cleanup
    const instance = await run();
    expect(instance.locale).toBe('pt');
    expect(instance.t('greet')).toBe('Olá');
  });

  it('falls back to navigator languages / source locale without a cookie', async () => {
    const instance = await run();
    expect(instance.locale).toBe('en'); // happy-dom reports en-US → narrows to en
  });
});

// what useLocale's setter and switchLocale run on this page
type Run = (locale: string, options?: SwitchLocaleOptions) => Promise<void>;
const switchOf = (instance: Verbaly): Run =>
  (instance as unknown as Record<symbol, Run>)[Symbol.for('verbaly.switch')]!;

describe('changing language in the browser', () => {
  afterEach(() => {
    setRouting('no-prefix');
    history.replaceState(null, '', '/');
  });

  // a page opened on an address, as the browser and Nuxt both see it
  async function at(address: string, baseURL?: string): Promise<Verbaly> {
    history.replaceState(null, '', address);
    setRequestUrl(address, baseURL);
    return run();
  }

  it('saves the choice in the cookie the server reads, under the name the project gave it', async () => {
    resetNuxtMock({ verbaly: { cookie: 'lang' } });
    const instance = await run();
    void switchOf(instance)('es', { now: true });
    expect(instance.locale).toBe('es');
    expect(document.cookie).toContain('lang=es');
    expect(document.cookie).not.toContain('verbaly-locale=es');
    expect((await run()).locale).toBe('en'); // the payload of this request still decides
    resetNuxtMock({ verbaly: { cookie: 'lang' } });
    expect((await run()).locale).toBe('es');
  });

  it('writes no cookie when the project turned it off', async () => {
    resetNuxtMock({ verbaly: { cookie: false } });
    await switchOf(await run())('es');
    expect(document.cookie).not.toContain('es');
  });

  it('goes to the same page in the other language through the router, with its query', async () => {
    setRouting('prefix-except-source');
    const instance = await at('/docs?page=2#top');
    await switchOf(instance)('es', { now: true });
    expect(pushed).toEqual(['/es/docs?page=2#top']);
    expect(instance.locale).toBe('es');
    expect(document.documentElement.lang).toBe('es');
  });

  it('leaves the base to the router, which adds it', async () => {
    setRouting('prefix-except-source');
    await switchOf(await at('/app/docs', '/app/'))('es');
    await switchOf(await at('/app/es', '/app/'))('en');
    expect(pushed).toEqual(['/es/docs', '/']);
  });

  it('keeps <html lang> on the page that stays when a guard says no', async () => {
    setRouting('prefix-except-source');
    const instance = await at('/docs');
    refuseNext(new Error('a guard said no'));
    await switchOf(instance)('es');
    expect(instance.locale).toBe('en');
    expect(document.documentElement.lang).toBe('en');
  });
});
