import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig, resolveConfig, type VerbalyConfig } from '../src/config/config';
import { generateDts } from '../src/emit/codegen';
import { clientModules } from '../src/emit/plugin';
import { renderHtml } from '../src/emit/render';
import { renderSite } from '../src/emit/site';
import { doctor } from '../src/project/doctor';

const roots: string[] = [];
function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'verbaly-dates-'));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  return root;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const EN = { when: 'On {d:date/long} at {d:time}' };
const ES = { when: 'El {d:date/long} a las {d:time}' };
const PAGE = `<html lang="en"><body><p data-verbaly="when" data-verbaly-args='{"d":"2026-12-21T01:30:00Z"}'>x</p></body></html>`;

describe('timeZone in the config', () => {
  it('is the one written, and none when nobody wrote it', () => {
    expect(resolveConfig({}).timeZone).toBeUndefined();
    expect(resolveConfig({ timeZone: 'America/Lima' }).timeZone).toBe('America/Lima');
  });

  it('a name Intl does not know is said and left out, never thrown in every date', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(resolveConfig({ timeZone: 'Lima' }).timeZone).toBeUndefined();
    expect(warn.mock.calls.flat().join()).toContain('timeZone is "Lima" in your verbaly config');
  });

  it('reaches every instance the generated module makes, and a caller can still set another', () => {
    const module = (config: VerbalyConfig) =>
      clientModules(resolveConfig({ locales: ['en', 'es'], ...config }), { en: EN }).runtime();
    const written = module({ timeZone: 'America/Lima' });
    // after the options: a visitor with no zone saved passes undefined, which is not a choice
    expect(written).toMatch(
      /\.\.\.options,[^}]*timeZone: options\?\.timeZone \?\? 'America\/Lima',/,
    );
    expect(module({})).not.toContain('timeZone');
  });

  it('set only in the plugin is said: verbaly render writes the pages without it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const said = () => warn.mock.calls.flat().join('\n');
    const root = project({ 'verbaly.config.json': '{"timeZone":"UTC"}' });
    await loadConfig(root, { timeZone: 'UTC' }, { plugin: true });
    expect(said()).toBe('');
    const bare = project({ 'verbaly.config.json': '{}' });
    await loadConfig(bare, { timeZone: 'America/Lima' }, { plugin: true });
    expect(said()).toContain('timeZone is set in the plugin options');
    expect(said()).toContain('verbaly render');
  });

  it('writes the same page on any machine, in every language', async () => {
    const written = [];
    for (const zone of ['UTC', 'Asia/Tokyo']) {
      vi.stubEnv('TZ', zone);
      const root = project({
        'locales/en.json': JSON.stringify(EN),
        'locales/es.json': JSON.stringify(ES),
        'dist/index.html': PAGE,
      });
      await renderSite(
        resolveConfig({ root, locales: ['en', 'es'], render: {}, timeZone: 'America/Lima' }),
      );
      written.push(readFileSync(join(root, 'dist', 'es', 'index.html'), 'utf8'));
    }
    expect(written[0]).toContain('El 20 de diciembre de 2026 a las 20:30');
    expect(written[1]).toBe(written[0]);
  });

  it('is an option of renderHtml too, which reads no config', () => {
    const { html } = renderHtml(PAGE, {
      locale: 'en',
      sourceLocale: 'en',
      catalogs: { en: EN },
      timeZone: 'America/Lima',
    });
    expect(html).toContain('On December 20, 2026 at 8:30');
  });
});

describe('doctor, on dates written twice', () => {
  const look = async (config: VerbalyConfig, deps: Record<string, string>, catalog = EN) => {
    const root = project({
      'package.json': JSON.stringify({ dependencies: deps }),
      'locales/en.json': JSON.stringify(catalog),
      'src/app.ts': "t('when', { d: 1 });\n",
    });
    const { entries, ok } = await doctor(resolveConfig({ root, ...config }));
    return { ok, dates: entries.find((entry) => entry.check === 'dates') };
  };

  it('says it where a server or a build writes them first, and never fails the setup', async () => {
    for (const dep of ['next', 'nuxt', 'astro', '@sveltejs/kit']) {
      const { dates } = await look({}, { [dep]: '1' });
      expect(dates?.level, dep).toBe('warn');
      expect(dates?.message).toContain('1 text');
      expect(dates?.fix).toContain('timeZone');
    }
    expect((await look({ render: { site: 'dist' } }, { vite: '1' })).dates?.level).toBe('warn');
  });

  it('names the zone once there is one', async () => {
    const { dates } = await look({ timeZone: 'America/Lima' }, { next: '1' });
    expect(dates).toMatchObject({ level: 'ok', message: expect.stringContaining('America/Lima') });
  });

  it('is quiet where only the browser writes them, and with no date at all', async () => {
    expect((await look({}, { vite: '1' })).dates).toBeUndefined();
    expect((await look({}, { next: '1' }, { when: 'On {d}' })).dates).toBeUndefined();
  });
});

describe('what a date takes, for TypeScript', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const tsc = join(here, '..', '..', '..', 'node_modules', '.bin', 'tsc');
  const core = join(here, '..', '..', 'core', 'src', 'index.ts').replaceAll('\\', '/');

  function typecheck(source: string, lib: string[]): string {
    const dir = project({
      'tsconfig.json': JSON.stringify({
        compilerOptions: {
          strict: true,
          noEmit: true,
          module: 'esnext',
          target: 'es2022',
          lib,
          moduleResolution: 'bundler',
          types: [],
          skipLibCheck: false,
          paths: { verbaly: [core] },
        },
        include: ['*.ts'],
      }),
      'verbaly.d.ts': generateDts({ day: '{d:date}', clock: '{d:time}', both: EN.when }),
      'app.ts': `import { t } from 'verbaly/app';\n${source}`,
    });
    try {
      execFileSync(tsc, ['-p', dir], { encoding: 'utf8', shell: process.platform === 'win32' });
      return '';
    } catch (error) {
      return (error as { stdout: string }).stdout;
    }
  }

  it('a Date, a number, a text and the Temporal types that hold it, and no other', () => {
    const said = typecheck(
      `const z = Temporal.Now.zonedDateTimeISO('UTC');
t('day', { d: new Date() }); t('day', { d: 1 }); t('day', { d: '2026-12-21' });
t('day', { d: z }); t('day', { d: z.toInstant() }); t('day', { d: z.toPlainDate() });
t('clock', { d: z }); t('clock', { d: z.toPlainTime() }); t('clock', { d: z.toPlainDateTime() });
t('both', { d: z.toPlainDateTime() }); t('both', { d: '2026-12-21T01:30' });
t('day', { d: null });
t('day', { d: z.toPlainTime() });
t('clock', { d: z.toPlainDate() });
t('both', { d: z.toPlainDate() });
t('day', { d: z.toPlainDate().toPlainYearMonth() });
`,
      ['es2022', 'dom', 'esnext'],
    );
    const lines = [...said.matchAll(/app\.ts\((\d+),/g)].map(([, line]) => Number(line));
    expect(lines, said).toEqual([7, 8, 9, 10, 11]);
  }, 60_000);

  it('asks nothing of a project whose TypeScript has no Temporal', () => {
    expect(typecheck(`t('both', { d: new Date() });\n`, ['es2022', 'dom'])).toBe('');
  }, 60_000);
});
