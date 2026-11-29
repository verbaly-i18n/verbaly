import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { resolveConfig } from '../src/config/config';
import { renderSite } from '../src/emit/site';

// each file system lists a folder in its own order, so the pages are handed over in both orders
const order = vi.hoisted(() => ({ reverse: false }));
vi.mock('tinyglobby', async (importOriginal) => {
  const real = await importOriginal<typeof import('tinyglobby')>();
  return {
    ...real,
    glob: async (...args: Parameters<typeof real.glob>) => {
      const files = await real.glob(...args);
      return order.reverse ? [...files].reverse() : files;
    },
  };
});

function site(): string {
  const root = mkdtempSync(join(tmpdir(), 'verbaly-render-order-'));
  const dist = join(root, 'dist');
  mkdirSync(join(root, 'locales'), { recursive: true });
  mkdirSync(join(dist, 'docs'), { recursive: true });
  // no catalog has the keys the pages bind, so each page adds its key to the missing list
  writeFileSync(join(root, 'locales', 'en.json'), JSON.stringify({}));
  writeFileSync(join(root, 'locales', 'es.json'), JSON.stringify({}));
  // a title with no binding puts every page on the untranslated head list, which keeps an order too
  const page = (key: string) =>
    `<html><head><title>Site</title></head><body><p data-verbaly="${key}"></p></body></html>`;
  writeFileSync(join(dist, 'about.html'), page('a'));
  writeFileSync(join(dist, 'index.html'), page('b'));
  writeFileSync(join(dist, 'docs', 'index.html'), page('c'));
  return root;
}

describe('renderSite order', () => {
  it('writes the same sitemap and the same lists whatever order the disk lists the pages', async () => {
    const runs = [];
    for (const reverse of [false, true]) {
      order.reverse = reverse;
      const root = site();
      const cfg = resolveConfig({
        root,
        sourceLocale: 'en',
        render: { baseUrl: 'https://verb.dev', sitemap: true },
      });
      const result = await renderSite(cfg);
      runs.push({
        sitemap: readFileSync(join(root, 'dist', 'sitemap-i18n.xml'), 'utf8'),
        missing: result.missing.es,
        untranslatedHead: result.untranslatedHead,
      });
    }
    expect(runs[1]).toEqual(runs[0]);
    expect(runs[0]!.untranslatedHead).toEqual(['about.html', 'docs/index.html', 'index.html']);
    expect(runs[0]!.missing).toEqual(['a', 'c', 'b']);
  });
});
