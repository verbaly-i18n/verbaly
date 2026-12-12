import { describe, expect, it, vi } from 'vitest';
import { createVerbaly, scoped, type TFunction } from '../src/index';

const messages = {
  en: { nav: { home: 'Home', menu: { open: 'Open {name}' } }, cta: 'Buy' },
  es: { nav: { home: 'Inicio', menu: { open: 'Abrir {name}' } }, cta: 'Comprar' },
} as const;

describe('scoped, the prefix written once', () => {
  it('reads the keys under the prefix, with their params', () => {
    const v = createVerbaly({ locale: 'en', messages });
    expect(scoped(v.t, 'nav')('home')).toBe('Home');
    expect(scoped(v.t, 'nav')('menu.open', { name: 'it' })).toBe('Open it');
    expect(scoped(v.t, 'nav.menu')('open', { name: 'it' })).toBe('Open it');
  });

  // it holds the t it was given and nothing else, so a wrapper that tracks changes keeps doing it
  it('asks t on every call, so a language change reaches it', () => {
    const v = createVerbaly({ locale: 'en', messages });
    const asked: unknown[] = [];
    const t = ((...args: [never]) => (asked.push(args[0]), v.t(...args))) as unknown as typeof v.t;
    const nav = scoped(t, 'nav');
    expect(nav('home')).toBe('Home');
    v.setLocale('es');
    expect(nav('home')).toBe('Inicio');
    expect(asked).toEqual(['nav.home', 'nav.home']);
  });

  it('names the whole key when there is no such message', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const v = createVerbaly({ locale: 'en', messages });
    const loose = scoped(v.t as TFunction, 'nav');
    expect(loose('scoped_ghost')).toBe('nav.scoped_ghost');
    expect(warn.mock.calls.flat().join(' ')).toContain('nav.scoped_ghost');
    warn.mockRestore();
  });

  it('is typed by the dictionary t was built from', () => {
    const { t } = createVerbaly({ locale: 'en', messages });
    const menu = scoped(t, 'nav.menu');
    menu('open', { name: 'it' });
    const key: string = 'open';
    menu(key);
    scoped(t, `nav.${key}`)('anything');
    // @ts-expect-error no group is named nov
    scoped(t, 'nov');
    // @ts-expect-error a message is not a group
    scoped(t, 'cta');
    // @ts-expect-error nav.menu holds no opne
    menu('opne');
    // @ts-expect-error open takes a name
    menu('open');
    // @ts-expect-error home takes no params
    scoped(t, 'nav')('home', { name: 'it' });
  });
});
