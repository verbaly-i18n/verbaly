// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appInstance, chooseLocale, createVerbaly, putOnPage } from '../src/index';

const shared = globalThis as unknown as Record<symbol, unknown>;
const APP = Symbol.for('verbaly.app');
const PAGE = Symbol.for('verbaly.page');
const make = () => createVerbaly({ locale: 'en', messages: { en: { a: 'A' }, es: { a: 'Á' } } });

afterEach(() => {
  delete shared[APP];
  delete shared[PAGE];
  localStorage.clear();
});

describe('what the adapters share with verbaly/app', () => {
  it('reads the app instance in a browser and never on a server', () => {
    const v = (shared[APP] = make());
    expect(appInstance()).toBe(v);
    vi.stubGlobal('document', undefined);
    expect(appInstance()).toBeUndefined();
    vi.unstubAllGlobals();
  });

  it('keeps an instance on the page until its last provider leaves', () => {
    const v = make();
    const [first, second] = [putOnPage(v), putOnPage(v)];
    first();
    expect(shared[PAGE]).toEqual([v]);
    second();
    second();
    expect(shared[PAGE]).toEqual([]);
  });

  it('changes language through the switch the instance carries, else by itself', () => {
    const v = make();
    chooseLocale(v, 'es');
    expect([v.locale, document.documentElement.lang]).toEqual(['es', 'es']);
    const run = vi.fn();
    Object.assign(v, { [Symbol.for('verbaly.switch')]: run });
    chooseLocale(v, 'en');
    expect(run).toHaveBeenCalledWith('en', { now: true });
    expect(v.locale).toBe('es');
  });
});
