// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest';
import { createVerbaly } from '../src/verbaly';
import { switchInPlace, switchLocale } from '../src/locale';

function makeInstance() {
  return createVerbaly({
    locale: 'en',
    fallback: 'en',
    messages: { en: { hi: 'Hello' } },
    loaders: { es: () => Promise.resolve({ default: { hi: 'Hola' } }) },
  });
}

beforeEach(() => {
  // happy-dom keeps cookies per document: expire leftovers
  for (const pair of document.cookie.split(';')) {
    const name = pair.split('=')[0]?.trim();
    if (name) document.cookie = `${name}=; path=/; max-age=0`;
  }
  document.documentElement.removeAttribute('lang');
});

describe('switchLocale (browser)', () => {
  it('loads the catalog before switching: no flash of untranslated text', async () => {
    const v = makeInstance();
    await switchLocale(v, 'es');
    expect(v.locale).toBe('es');
    expect(v.t('hi')).toBe('Hola'); // catalog was awaited, not in flight
  });

  it('persists the choice in the cookie SSR integrations read', async () => {
    await switchLocale(makeInstance(), 'es');
    expect(document.cookie).toContain('verbaly-locale=es');
  });

  it('writes a custom cookie name and encodes the value', async () => {
    const v = makeInstance();
    await switchLocale(v, 'es-MX', { cookie: 'my-locale' });
    expect(document.cookie).toContain('my-locale=es-MX');
  });

  it('skips the cookie when cookie is false but still syncs <html lang>', async () => {
    await switchLocale(makeInstance(), 'es', { cookie: false });
    // value-specific: an expired leftover ('verbaly-locale=') from another test may linger
    expect(document.cookie).not.toContain('verbaly-locale=es');
    expect(document.documentElement.lang).toBe('es');
  });

  it('syncs <html lang> to the new locale', async () => {
    await switchLocale(makeInstance(), 'es');
    expect(document.documentElement.lang).toBe('es');
  });

  it('syncs <html dir> to the locale direction', async () => {
    await switchLocale(makeInstance(), 'ar');
    expect(document.documentElement.dir).toBe('rtl');
    await switchLocale(makeInstance(), 'es');
    expect(document.documentElement.dir).toBe('ltr');
  });
});

describe('switchLocale (one after another)', () => {
  // each catalog lands when the test says so, in any order
  function held() {
    const land: Record<string, () => void> = {};
    const loader = (locale: string, hi: string) => () =>
      new Promise<{ default: { hi: string } }>((resolve) => {
        land[locale] = () => resolve({ default: { hi } });
      });
    const instance = createVerbaly({
      locale: 'en',
      fallback: 'en',
      messages: { en: { hi: 'Hello' } },
      loaders: { es: loader('es', 'Hola'), pt: loader('pt', 'Olá') },
    });
    return { instance, land };
  }

  it('ends in the last language asked for, whichever catalog lands last', async () => {
    const { instance, land } = held();
    const first = switchLocale(instance, 'es');
    const second = switchLocale(instance, 'pt');
    land.pt!();
    await second;
    land.es!();
    await first;
    expect(instance.locale).toBe('pt');
    expect(document.cookie).toContain('verbaly-locale=pt');
    expect(document.documentElement.lang).toBe('pt');
  });

  it('does not make one instance wait for what another one was asked', async () => {
    const one = held();
    const two = held();
    const es = switchLocale(one.instance, 'es');
    const pt = switchLocale(two.instance, 'pt');
    two.land.pt!();
    one.land.es!();
    await Promise.all([es, pt]);
    expect([one.instance.locale, two.instance.locale]).toEqual(['es', 'pt']);
  });

  it('switches and saves at once with now, as the setter of useLocale needs', async () => {
    const { instance, land } = held();
    const slow = switchLocale(instance, 'es');
    void switchLocale(instance, 'pt', { now: true });
    // read back in the same tick: nothing was awaited
    expect(instance.locale).toBe('pt');
    expect(document.cookie).toContain('verbaly-locale=pt');
    expect(document.documentElement.lang).toBe('pt');
    land.es!();
    await slow;
    expect(instance.locale).toBe('pt');
  });
});

describe('switchInPlace, the switch of a project with no language in its urls', () => {
  it('does what switchLocale does there: catalog first, then the page and both saved choices', async () => {
    const v = makeInstance();
    await switchInPlace(v, 'es', { cookie: 'in-place' });
    expect(v.t('hi')).toBe('Hola');
    expect(document.cookie).toContain('in-place=es');
    expect(localStorage.getItem('in-place')).toBe('es');
    expect(document.documentElement.lang).toBe('es');
  });

  it('lets the last language asked for win over a slower catalog', async () => {
    const v = makeInstance();
    const slow = switchInPlace(v, 'es');
    await switchInPlace(v, 'en');
    await slow;
    expect(v.locale).toBe('en');
    expect(document.documentElement.lang).toBe('en');
  });
});
