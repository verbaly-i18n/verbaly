import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stableKey } from '@verbaly/compiler';
import { createServer } from 'vite';
import { describe, expect, it, vi } from 'vitest';
import verbalyPlugin from '../src/index';

// a real dev server, so the file watcher is Vite's own and sees the catalog replaced on disk
const SERVE_TIMEOUT = 30_000;
const core = fileURLToPath(new URL('../../core/src/index.ts', import.meta.url));
const HELLO = stableKey('Hello');
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function project(): string {
  const root = mkdtempSync(join(tmpdir(), 'verbaly-vite-serve-'));
  mkdirSync(join(root, 'locales'));
  mkdirSync(join(root, 'src'));
  writeFileSync(join(root, 'verbaly.config.json'), JSON.stringify({ sourceLocale: 'en' }));
  writeFileSync(join(root, 'locales', 'en.json'), '{}\n');
  writeFileSync(join(root, 'locales', 'es.json'), '{}\n');
  writeFileSync(join(root, 'src', 'main.ts'), "import { t } from 'verbaly';\nt`Hello`;\n");
  return root;
}

describe('a dev server writing the catalogs back', () => {
  // Proved able to fail by leaving the plugin's own writes unrecorded: the echo reloads again.
  it(
    'hears its own write of each catalog once, and takes it for its own',
    async () => {
      const root = project();
      const server = await createServer({
        root,
        configFile: false,
        logLevel: 'silent',
        appType: 'custom',
        plugins: [verbalyPlugin()],
        resolve: { alias: { verbaly: core } },
        server: { middlewareMode: true, ws: false },
      });
      try {
        const sent = vi.spyOn(server.ws, 'send');
        const reloads = () =>
          sent.mock.calls.filter(
            ([payload]) => (payload as { type?: string })?.type === 'full-reload',
          ).length;
        const heard: string[] = [];
        // by name: the watcher reports the real path (macOS /private/var, a Windows long name)
        const isEs = (file: string) =>
          basename(file) === 'es.json' && basename(dirname(file)) === 'locales';
        for (const event of ['add', 'change'] as const) {
          server.watcher.on(event, (file) => {
            if (isEs(file)) heard.push(event);
          });
        }
        await server.transformRequest('/src/main.ts');
        await vi.waitFor(
          () =>
            expect(JSON.parse(readFileSync(join(root, 'locales', 'es.json'), 'utf8'))).toEqual({
              [HELLO]: '',
            }),
          { timeout: 10_000, interval: 50 },
        );
        expect(reloads()).toBe(1);
        // what the watcher reports of those writes arrives later, and must change nothing
        await vi.waitFor(() => expect(heard.length).toBeGreaterThan(0), {
          timeout: 10_000,
          interval: 50,
        });
        await sleep(300);
        // one event for one save: add or change is the watcher's word for a file replaced whole
        expect(heard).toHaveLength(1);
        expect(reloads()).toBe(1);
        // a person's edit still reaches the page
        writeFileSync(join(root, 'locales', 'es.json'), JSON.stringify({ [HELLO]: 'Hola' }));
        await vi.waitFor(() => expect(reloads()).toBe(2), { timeout: 10_000, interval: 50 });
      } finally {
        await server.close();
      }
    },
    SERVE_TIMEOUT,
  );
});
