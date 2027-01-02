import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const request = { header: 'es', reads: 0 };

vi.mock('next/headers', () => ({
  cookies: () => Promise.resolve({ get: () => undefined }),
  headers: () => {
    request.reads += 1;
    return Promise.resolve({ get: () => request.header });
  },
}));

// React as a Server Component gets it: use() waits by throwing, and cache() lasts one request
const settled = new WeakMap<Promise<unknown>, { value?: unknown; error?: unknown }>();
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  cache: <T>(read: (...args: string[]) => T) => {
    const held = new Map<string, T>();
    return (...args: string[]): T => {
      const key = args.join();
      if (!held.has(key)) held.set(key, read(...args));
      return held.get(key)!;
    };
  },
  use: (promise: Promise<unknown>) => {
    const done = settled.get(promise);
    if (!done) throw promise;
    if ('error' in done) throw done.error;
    return done.value;
  },
}));

// renders it again each time what it waited for arrives, as React does
async function render<T>(component: () => T): Promise<T> {
  for (;;) {
    try {
      return component();
    } catch (thrown) {
      if (!(thrown instanceof Promise)) throw thrown;
      await thrown.then(
        (value) => settled.set(thrown, { value }),
        (error: unknown) => settled.set(thrown, { error }),
      );
    }
  }
}

beforeEach(() => {
  vi.resetModules();
  request.header = 'es';
  request.reads = 0;
});

describe('the hooks of @verbaly/next/client in a Server Component', () => {
  it('useT answers in the language of the request, and reads it once for every component', async () => {
    const { useT } = await import('../src/shared');
    expect(await render(() => useT()('greeting'))).toBe('Hola');
    expect(await render(() => useT()('greeting'))).toBe('Hola');
    expect(request.reads).toBe(1);
  });

  it('useT is the t that getT gives, so a page with both says one language', async () => {
    const { useT } = await import('../src/shared');
    const { getT } = await import('../src/server');
    expect(await render(() => useT())).toBe(await getT());
  });

  it('useVerbaly is the instance of the request', async () => {
    const { useVerbaly } = await import('../src/shared');
    expect(await render(() => useVerbaly().locale)).toBe('es');
  });

  it('useLocale says the language, and its setter says where it works', async () => {
    const { useLocale } = await import('../src/shared');
    const [locale, setLocale] = await render(() => useLocale());
    expect(locale).toBe('es');
    expect(() => setLocale('en')).toThrow(
      "add 'use client' to the component that calls its setter",
    );
  });

  // a Server Component that shows it reads the provider, as before: a static export has no request
  it('shows the <Trans> of the browser', async () => {
    const { Trans } = await import('../src/shared');
    expect(Trans).toBe((await import('../src/use-client')).Trans);
  });

  it('has every name the browser has, or a component breaks on the side that lacks it', async () => {
    const shared = Object.keys(await import('../src/shared')).sort();
    expect(shared).toEqual(Object.keys(await import('../src/use-client')).sort());
  });

  it('is what the server resolves: the first condition that matches wins', () => {
    const file = join(import.meta.dirname, '..', 'package.json');
    const { exports } = JSON.parse(readFileSync(file, 'utf8')) as {
      exports: Record<string, Record<string, string>>;
    };
    expect(Object.keys(exports['./client']!)).toEqual(['types', 'react-server', 'import']);
  });
});
