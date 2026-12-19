import type { NuxtModule } from '@nuxt/schema';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import verbalyModule, { type VerbalyNuxtOptions } from '../src/module';
import type { NuxtPageLike } from '../src/pages';

interface ViteConfigCapture {
  plugins?: unknown[];
}
interface Hooks {
  'vite:extendConfig': (config: ViteConfigCapture) => void;
  'prepare:types': (options: { references: Array<{ path: string }> }) => Promise<void>;
  'pages:resolved': (pages: NuxtPageLike[]) => Promise<void>;
  'modules:done': () => Promise<void>;
  'imports:extend': (imports: Array<{ name: string; as?: string; from: string }>) => void;
  'components:extend': (components: Array<Record<string, unknown>>) => void;
}

function makeNuxt(configOptions?: VerbalyNuxtOptions, rootDir = '/srv/app') {
  const hooks: Partial<Hooks> = {};
  const nuxt = {
    options: {
      rootDir,
      srcDir: join(rootDir, 'app'),
      dir: { pages: 'pages' },
      routeRules: undefined as Record<string, object> | undefined,
      buildDir: join(rootDir, '.nuxt'),
      plugins: ['app-plugin.ts'] as unknown[],
      build: { transpile: [] as unknown[] },
      runtimeConfig: { public: {} as Record<string, unknown> },
      ...(configOptions ? { verbaly: configOptions } : {}),
    },
    hook(name: keyof Hooks, fn: unknown) {
      hooks[name] = fn as never;
    },
  };
  return { nuxt, hooks };
}

const tempDirs: string[] = [];
function tempRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'verbaly-nuxt-'));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const slashes = (value: unknown): string => String(value).replaceAll('\\', '/');

describe('verbalyModule', () => {
  it('prepends the runtime plugin: the instance must exist before app code', () => {
    const { nuxt } = makeNuxt();
    verbalyModule(undefined, nuxt);
    expect(slashes(nuxt.options.plugins[0])).toMatch(/runtime\/plugin\.js$/);
    expect(nuxt.options.plugins[1]).toBe('app-plugin.ts');
  });

  it('gives every component the composables and <Trans> with no import', () => {
    const { nuxt, hooks } = makeNuxt();
    verbalyModule(undefined, nuxt);
    const imports = [{ name: 'ref', from: 'vue' }];
    hooks['imports:extend']!(imports);
    const from = Object.fromEntries(imports.map((entry) => [entry.name, entry.from]));
    for (const name of ['useT', 'useLocale', 'useVerbaly']) expect(from[name]).toBe('@verbaly/vue');
    // a file, because Nuxt resolves what it auto-imports before any plugin answers verbaly/app
    for (const name of ['localePath', 'switchLocale'])
      expect(from[name]).toMatch(/^[^\\]*\/runtime\/app$/);
    const components: Array<Record<string, unknown>> = [];
    hooks['components:extend']!(components);
    expect(components).toEqual([
      expect.objectContaining({ pascalName: 'Trans', export: 'Trans', filePath: '@verbaly/vue' }),
    ]);
  });

  it('leaves a name the app already uses to the app', () => {
    const { nuxt, hooks } = makeNuxt();
    verbalyModule(undefined, nuxt);
    const imports = [
      { name: 'useLocale', from: '/srv/app/app/composables/useLocale' },
      { name: 'default', as: 'useT', from: '/srv/app/app/utils/t' },
    ];
    hooks['imports:extend']!(imports);
    expect(imports.filter((entry) => (entry.as ?? entry.name) === 'useLocale')).toHaveLength(1);
    expect(imports.filter((entry) => (entry.as ?? entry.name) === 'useT')).toHaveLength(1);
    const components = [{ pascalName: 'Trans', filePath: '/srv/app/app/components/Trans.vue' }];
    hooks['components:extend']!(components);
    expect(components).toHaveLength(1);
  });

  it('transpiles the runtime directory', () => {
    const { nuxt } = makeNuxt();
    verbalyModule(undefined, nuxt);
    expect(nuxt.options.build.transpile.map(slashes)).toContainEqual(
      expect.stringMatching(/runtime$/),
    );
  });

  it('adds a fresh @verbaly/vite instance per Vite build', () => {
    const { nuxt, hooks } = makeNuxt();
    verbalyModule(undefined, nuxt);
    const extend = hooks['vite:extendConfig']!;

    const client: ViteConfigCapture = {};
    const server: ViteConfigCapture = { plugins: [] };
    extend(client);
    extend(server);

    const clientPlugin = client.plugins?.[0] as { name: string };
    const serverPlugin = server.plugins?.[0] as { name: string };
    expect(clientPlugin.name).toBe('verbaly');
    expect(serverPlugin.name).toBe('verbaly');
    expect(clientPlugin).not.toBe(serverPlugin); // no shared state across builds
  });

  it('merges configKey options with inline options: inline wins', () => {
    const { nuxt } = makeNuxt({ cookie: 'from-config', fallback: 'pt' });
    verbalyModule({ cookie: 'inline' }, nuxt);
    expect(nuxt.options.runtimeConfig.public.verbaly).toEqual({
      cookie: 'inline',
      fallback: 'pt',
    });
  });

  it('keeps compiler options out of runtimeConfig: only negotiation rides it', () => {
    const { nuxt } = makeNuxt();
    verbalyModule({ locales: ['en', 'es'], cookie: false }, nuxt);
    expect(nuxt.options.runtimeConfig.public.verbaly).toEqual({ cookie: false });
  });

  it('getOptions merges configKey options with inline overrides', async () => {
    const { nuxt } = makeNuxt({ cookie: 'from-config', fallback: 'pt' });
    expect(await verbalyModule.getOptions({ cookie: 'inline' }, nuxt)).toEqual({
      cookie: 'inline',
      fallback: 'pt',
    });
    // no args at all: an empty options object, never a throw on the optional chains
    expect(await verbalyModule.getOptions()).toEqual({});
  });

  it('writes the dts into the .nuxt slot and registers the type reference', async () => {
    const root = tempRoot();
    const { nuxt, hooks } = makeNuxt(undefined, root);
    verbalyModule(undefined, nuxt);
    const references: Array<{ path: string }> = [];
    await hooks['prepare:types']!({ references });

    const file = join(root, '.nuxt', 'verbaly.d.ts');
    expect(references).toEqual([{ path: file }]);
    expect(readFileSync(file, 'utf8')).toContain('verbaly');
    expect(existsSync(join(root, 'verbaly.d.ts'))).toBe(false); // never in the project root
  });

  it('types a key only the code has, since nuxi typecheck stops at these types', async () => {
    const root = tempRoot();
    mkdirSync(join(root, 'app', 'pages'), { recursive: true });
    mkdirSync(join(root, 'locales'));
    writeFileSync(join(root, 'locales', 'en.json'), '{"greet":"Hello"}');
    writeFileSync(
      join(root, 'app', 'pages', 'index.vue'),
      "<script setup>\nconst t = useT();\n</script>\n<template><h1>{{ t.id('hero.title')`Welcome` }}</h1></template>\n",
    );
    const { nuxt, hooks } = makeNuxt(undefined, root);
    verbalyModule(undefined, nuxt);
    await hooks['prepare:types']!({ references: [] });

    const types = readFileSync(join(root, '.nuxt', 'verbaly.d.ts'), 'utf8');
    expect(types).toContain('"greet"');
    expect(types).toContain('"hero.title"');
    // preparing the types writes no catalog
    expect(readFileSync(join(root, 'locales', 'en.json'), 'utf8')).toBe('{"greet":"Hello"}');
  });

  it('an explicit dts option wins over the slot', async () => {
    const root = tempRoot();
    const { nuxt, hooks } = makeNuxt(undefined, root);
    verbalyModule({ dts: 'types/i18n.d.ts' }, nuxt);
    const references: Array<{ path: string }> = [];
    await hooks['prepare:types']!({ references });

    const file = join(root, 'types', 'i18n.d.ts');
    expect(references).toEqual([{ path: file }]);
    expect(existsSync(file)).toBe(true);
  });

  it('dts: false turns the types slot off', async () => {
    const root = tempRoot();
    const { nuxt, hooks } = makeNuxt(undefined, root);
    verbalyModule({ dts: false }, nuxt);
    const references: Array<{ path: string }> = [];
    await hooks['prepare:types']!({ references });

    expect(references).toHaveLength(0);
    expect(existsSync(join(root, '.nuxt', 'verbaly.d.ts'))).toBe(false);
  });

  it.each([
    [undefined, ['/about']],
    ['prefix-except-source', ['/about', '/es/about', '/pt/about']],
    ['prefix-all', ['/about', '/en/about', '/es/about', '/pt/about']],
  ] as const)('gives a page its addresses under routing %s', async (routing, addresses) => {
    const root = tempRoot();
    writeFileSync(
      join(root, 'verbaly.config.json'),
      JSON.stringify({ locales: ['en', 'es', 'pt'], ...(routing && { routing }) }),
    );
    const { nuxt, hooks } = makeNuxt(undefined, root);
    verbalyModule(undefined, nuxt);
    const pages: NuxtPageLike[] = [{ path: '/about' }];
    await hooks['pages:resolved']!(pages);
    expect(pages.map(({ path }) => path).sort()).toEqual(addresses);
  });

  it.each([
    ['prefix-except-source', 'about.vue', ['/admin/**', '/es/admin/**']],
    ['prefix-all', 'about.vue', ['/admin/**', '/en/admin/**', '/es/admin/**']],
    ['no-prefix', 'about.vue', ['/admin/**']],
    // the app routes its languages itself, so its rules are its own too
    ['prefix-except-source', '[[locale]]', ['/admin/**']],
    ['prefix-except-source', undefined, ['/admin/**', '/es/admin/**']],
  ])('under %s, with pages/%s, the route rules cover %j', async (routing, page, covered) => {
    const root = tempRoot();
    const config = { locales: ['en', 'es'], routing };
    writeFileSync(join(root, 'verbaly.config.json'), JSON.stringify(config));
    if (page) mkdirSync(join(root, 'app', 'pages', page), { recursive: true });
    const { nuxt, hooks } = makeNuxt(undefined, root);
    nuxt.options.routeRules = { '/admin/**': { appMiddleware: 'auth' } };
    verbalyModule(undefined, nuxt);
    await hooks['modules:done']!();
    expect(Object.keys(nuxt.options.routeRules).sort()).toEqual(covered);
  });

  it('is assignable to Nuxt NuxtModule (type-level)', () => {
    const typed: NuxtModule<VerbalyNuxtOptions> = verbalyModule;
    expect(typeof typed).toBe('function');
  });

  it('lets Nuxt infer the configKey options for nuxt.config typing (type-level)', () => {
    // mirrors the conditional Nuxt emits in .nuxt/types/modules.d.ts: defaults must be any
    type Inferred =
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      typeof verbalyModule extends NuxtModule<infer O, any, boolean>
        ? Partial<O>
        : Record<string, unknown>;
    const ok: Inferred = { cookie: false, fallback: 'en', locales: ['en', 'es'] };
    // @ts-expect-error a typo must be rejected: if this compiles, inference degraded to Record
    const typo: Inferred = { cokie: false };
    expect([ok, typo]).toBeDefined();
  });
});
