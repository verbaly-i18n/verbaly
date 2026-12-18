import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { HOT_MESSAGES, stableKey } from '@verbaly/compiler';
import { createServer, type ViteDevServer } from 'vite';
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

const serve = (root: string): Promise<ViteDevServer> =>
  createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    appType: 'custom',
    plugins: [verbalyPlugin()],
    resolve: { alias: { verbaly: core } },
    server: { middlewareMode: true, ws: false },
  });

describe('a dev server writing the catalogs back', () => {
  // Proved able to fail by leaving the plugin's own writes unrecorded: the echo wrote again.
  it(
    'hears its own write of each catalog once, and takes it for its own',
    async () => {
      const root = project();
      const server = await serve(root);
      try {
        const sent = vi.spyOn(server.ws, 'send');
        const texts = () =>
          (sent.mock.calls as unknown[][])
            .filter(([event]) => event === HOT_MESSAGES)
            .map(([, data]) => (data as { messages: unknown }).messages);
        const reloads = () =>
          (sent.mock.calls as unknown[][]).filter(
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
        // what the watcher reports of those writes arrives later, and must change nothing
        await vi.waitFor(() => expect(heard.length).toBeGreaterThan(0), {
          timeout: 10_000,
          interval: 50,
        });
        await sleep(300);
        // one event for one save: add or change is the watcher's word for a file replaced whole
        expect(heard).toHaveLength(1);
        // the page had the text from the start, so none of this is news to it
        expect(texts()).toEqual([]);
        // a person's edit still reaches the page, with no reload
        writeFileSync(join(root, 'locales', 'es.json'), JSON.stringify({ [HELLO]: 'Hola' }));
        await vi.waitFor(() => expect(texts()).toEqual([{ es: { [HELLO]: 'Hola' } }]), {
          timeout: 10_000,
          interval: 50,
        });
        expect(reloads()).toBe(0);
      } finally {
        await server.close();
      }
    },
    SERVE_TIMEOUT,
  );

  // Proved able to fail by sending it from transform: the page ran the update before its text.
  it(
    'hands the page a new text before the update that shows it',
    async () => {
      const root = project();
      const main = join(root, 'src', 'main.ts');
      const code = (text: string) =>
        `import { t } from 'verbaly';\nt\`${text}\`;\nimport.meta.hot?.accept();\n`;
      writeFileSync(main, code('Hello'));
      const server = await serve(root);
      try {
        await server.transformRequest('/src/main.ts');
        // the first write reads the disk, so a save before it would travel with that write
        const en = join(root, 'locales', 'en.json');
        await vi.waitFor(() => expect(readFileSync(en, 'utf8')).toContain('Hello'), {
          timeout: 10_000,
          interval: 50,
        });
        const sent = vi.spyOn(server.ws, 'send');
        const order = () =>
          (sent.mock.calls as unknown[][]).map(([event]) =>
            typeof event === 'string' ? event : (event as { type: string }).type,
          );
        writeFileSync(main, code('Fresh news'));
        await vi.waitFor(() => expect(order()).toContain('update'), {
          timeout: 10_000,
          interval: 50,
        });
        expect(order()).toEqual([HOT_MESSAGES, 'update']);
        expect((sent.mock.calls as unknown[][])[0]![1]).toEqual({
          messages: { en: { [stableKey('Fresh news')]: 'Fresh news' } },
          repaint: false,
        });
      } finally {
        await server.close();
      }
    },
    SERVE_TIMEOUT,
  );
});
