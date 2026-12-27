import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

// what a page pays before its first text: each Intl constructor blocks it, the first one the most
const CONSTRUCTORS = [
  'DateTimeFormat',
  'NumberFormat',
  'PluralRules',
  'ListFormat',
  'RelativeTimeFormat',
  'DisplayNames',
] as const;

describe('starting up', () => {
  let built: string[];

  beforeEach(() => {
    built = [];
    // the caches of intl.ts live with the module, so each test starts from a fresh one
    vi.resetModules();
    for (const name of CONSTRUCTORS) {
      const Real = Intl[name] as unknown as new (...args: unknown[]) => object;
      (vi.spyOn(Intl, name) as unknown as Mock).mockImplementation(function (...args: unknown[]) {
        built.push(name);
        return new Real(...args);
      });
    }
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('builds no Intl object for an app whose texts format nothing', async () => {
    const { createVerbaly } = await import('../src/index');
    const v = createVerbaly({ locale: 'en', messages: { en: { hi: 'Hello {name}' } } });
    expect(v.t('hi', { name: 'Ana' })).toBe('Hello Ana');
    expect(built).toEqual([]);
  });

  it('still asks once whether a zone somebody set exists', async () => {
    const { createVerbaly } = await import('../src/index');
    createVerbaly({ locale: 'en', timeZone: 'America/Lima' });
    createVerbaly({ locale: 'en', timeZone: 'America/Lima' });
    expect(built).toEqual(['DateTimeFormat']);
  });
});
