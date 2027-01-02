import fs, {
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from '../src/config/config';
import { detectHost } from '../src/config/host';
import { init } from '../src/project/init';

function makeRoot() {
  return mkdtempSync(join(tmpdir(), 'verbaly-init-'));
}

describe('init', () => {
  it('scaffolds config + source catalog with defaults', async () => {
    const root = makeRoot();
    const result = await init({ root });
    expect(result.created).toEqual(['verbaly.config.mjs', 'locales/en.json']);
    expect(result.skipped).toEqual([]);
    expect(readFileSync(join(root, 'locales/en.json'), 'utf8')).toBe('{}\n');
  });

  it('writes a loadable config honoring flags', async () => {
    const root = makeRoot();
    await init({ root, sourceLocale: 'es', locales: ['en', 'pt'], dir: 'i18n' });
    for (const locale of ['es', 'en', 'pt']) {
      expect(existsSync(join(root, `i18n/${locale}.json`))).toBe(true);
    }
    const cfg = await loadConfig(root);
    expect(cfg.sourceLocale).toBe('es');
    expect(cfg.dir).toBe(join(root, 'i18n'));
    expect(cfg.locales).toEqual(expect.arrayContaining(['es', 'en', 'pt']));
  });

  it('emits a .ts config when tsconfig.json exists', async () => {
    const root = makeRoot();
    writeFileSync(join(root, 'tsconfig.json'), '{}');
    const result = await init({ root });
    expect(result.configFile).toBe('verbaly.config.ts');
    const source = readFileSync(join(root, 'verbaly.config.ts'), 'utf8');
    expect(source).toContain('satisfies VerbalyConfig');
  });

  it('never overwrites an existing config or catalog', async () => {
    const root = makeRoot();
    writeFileSync(join(root, 'verbaly.config.json'), '{"sourceLocale":"fr"}');
    await init({ root, locales: ['de'] });
    const result = await init({ root, locales: ['de'] });
    expect(result.created).toEqual([]);
    expect(result.skipped).toEqual(['verbaly.config.json', 'locales/fr.json', 'locales/de.json']);
    expect(readFileSync(join(root, 'verbaly.config.json'), 'utf8')).toBe('{"sourceLocale":"fr"}');
  });

  it('scaffolds where an existing config says, not where the defaults would', async () => {
    // the config is the answer to both questions init was guessing: a second set is the bug
    const root = makeRoot();
    writeFileSync(
      join(root, 'verbaly.config.json'),
      '{"dir":"locale","sourceLocale":"es","locales":["es"]}',
    );
    const result = await init({ root });
    expect(result.created).toEqual(['locale/es.json']);
    expect(existsSync(join(root, 'locales'))).toBe(false);
    expect(existsSync(join(root, 'locale/en.json'))).toBe(false);
  });

  it('lets a flag win over the config file it read', async () => {
    const root = makeRoot();
    writeFileSync(join(root, 'verbaly.config.json'), '{"dir":"locale","sourceLocale":"es"}');
    const result = await init({ root, dir: 'i18n' });
    expect(result.created).toEqual(['i18n/es.json']);
  });

  it('dedupes the source locale from --locales', async () => {
    const root = makeRoot();
    const result = await init({ root, locales: ['en', 'es'] });
    expect(result.created.filter((f) => f === 'locales/en.json')).toHaveLength(1);
  });

  it('detects vite and suggests @verbaly/vite', async () => {
    const root = makeRoot();
    writeFileSync(join(root, 'package.json'), '{"devDependencies":{"vite":"^8.0.0"}}');
    const result = await init({ root });
    expect(result.host).toBe('vite');
    expect(result.next.join(' ')).toContain('@verbaly/vite');
  });

  it('says how to add a language when the project starts with only its source', async () => {
    const root = makeRoot();
    writeFileSync(join(root, 'package.json'), '{"devDependencies":{"vite":"^8.0.0"}}');
    expect((await init({ root })).next).toContain(
      "add a language: locales: ['en', 'es'] in verbaly.config.mjs, then npx verbaly extract",
    );
    const two = makeRoot();
    expect((await init({ root: two, locales: ['es'] })).next.join(' ')).not.toContain(
      'add a language',
    );
  });

  it('routes other bundlers to @verbaly/unplugin', async () => {
    const root = makeRoot();
    writeFileSync(join(root, 'package.json'), '{"devDependencies":{"webpack":"^5.0.0"}}');
    expect(detectHost(root)?.name).toBe('webpack');
    expect((await init({ root })).next.join(' ')).toContain('@verbaly/unplugin');
  });

  it('picks the meta-framework over the bundler it runs on', async () => {
    // a Nuxt or SvelteKit app also has vite: the vite plugin alone skips their integration
    const nuxt = makeRoot();
    writeFileSync(join(nuxt, 'package.json'), '{"dependencies":{"nuxt":"^4.0.0","vite":"^8.0.0"}}');
    expect(detectHost(nuxt)?.pkg).toBe('@verbaly/nuxt');
    expect((await init({ root: nuxt })).next.join(' ')).toContain('nuxt.config');

    const kit = makeRoot();
    writeFileSync(join(kit, 'package.json'), '{"devDependencies":{"@sveltejs/kit":"^2.0.0"}}');
    expect(detectHost(kit)?.name).toBe('sveltekit');
    expect(detectHost(kit)?.pkg).toBe('@verbaly/vite');
  });

  it('falls back to CLI guidance without a bundler', async () => {
    const root = makeRoot();
    const result = await init({ root });
    expect(result.host).toBeUndefined();
    expect(result.next.join(' ')).toContain('verbaly extract');
  });
});

describe('init in a project that already translates', () => {
  // what Memos looked like: react-i18next, Vite, and a <locale>.json per language in src/locales
  function moving(): string {
    const root = makeRoot();
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({
        dependencies: { i18next: '^26.0.0', 'react-i18next': '^17.0.0', verbaly: '^0.70.0' },
        devDependencies: { vite: '^8.0.0', '@verbaly/vite': '^0.70.0' },
      }),
    );
    mkdirSync(join(root, 'src', 'locales'), { recursive: true });
    writeFileSync(join(root, 'src', 'locales', 'en.json'), '{"hi":"Hi {{name}}"}');
    writeFileSync(join(root, 'src', 'locales', 'es.json'), '{"hi":"Hola {{name}}"}');
    return root;
  }

  // Proved able to fail without the look around: an empty locales/en.json beside 46 catalogs.
  it('points the config at the catalogs it has, and scaffolds no second set', async () => {
    const root = moving();
    const result = await init({ root });

    expect(result.found).toBe('src/locales');
    expect(result.created).toEqual(['verbaly.config.mjs']);
    expect(result.skipped).toEqual(['src/locales/en.json']);
    expect(existsSync(join(root, 'locales'))).toBe(false);
    const cfg = await loadConfig(root);
    expect(cfg.dir).toBe(join(root, 'src', 'locales'));
    expect(cfg.locales).toEqual(['en', 'es']);
  });

  it('names migrate for those catalogs, and only the packages that are not there', async () => {
    const result = await init({ root: moving() });

    expect(result.next).toEqual([
      'npm install -D @verbaly/compiler',
      'add verbaly() to the plugins in vite.config',
      'port the i18next and react-i18next catalogs: npx verbaly migrate reports, --write applies',
      'write t`…` in your app and start your dev server: it fills the catalogs',
      'using a coding agent? npx skills add verbaly-i18n/verbaly teaches it this cycle',
    ]);
  });

  it('looks around only for a config it writes, never past a --dir or a config file', async () => {
    const flagged = moving();
    expect((await init({ root: flagged, dir: 'i18n' })).found).toBeUndefined();
    const configured = moving();
    writeFileSync(join(configured, 'verbaly.config.json'), '{"dir":"translations"}');
    expect((await init({ root: configured })).found).toBeUndefined();
  });
});

describe('init in an app that already has texts', () => {
  const PAGE = 'export const App = () => <main><h1>Welcome back</h1><Out /> Log out</main>;\n';
  const app = (files: Record<string, string>, dependencies = {}) => {
    const root = makeRoot();
    const pkg = { dependencies: { vite: '^8.0.0', react: '^19.0.0', ...dependencies } };
    writeFileSync(join(root, 'package.json'), JSON.stringify(pkg));
    writeFileSync(join(root, 'index.html'), '');
    for (const [file, text] of Object.entries(files)) {
      mkdirSync(join(root, file, '..'), { recursive: true });
      writeFileSync(join(root, file), text);
    }
    return root;
  };
  const steps = async (root: string) => (await init({ root })).next;

  it('says how many, and the command that prepares them, before the one to write new ones', async () => {
    const next = await steps(app({ 'components/App.tsx': PAGE, 'src/App.test.tsx': PAGE }));
    const wrap = next.findIndex((step) => step.includes('verbaly wrap'));
    expect(next[wrap]).toBe(
      'your app has 1 text in plain JSX: npx verbaly wrap lists it, --write prepares it',
    );
    expect(next[wrap + 1]).toContain('write t`…`');
  });

  it('promises only what wrap writes', async () => {
    const email = "import { Html } from '@react-email/components';\n" + PAGE;
    const some = await steps(app({ 'src/App.tsx': PAGE, 'src/Hi.tsx': email }));
    expect(some.join('\n')).toContain(
      'has 2 texts in plain JSX: npx verbaly wrap --write prepares 1, and names the line the others wait for',
    );
    const none = await steps(app({ 'src/Hi.tsx': email }));
    expect(none.join('\n')).toContain('npx verbaly wrap lists it, with the line each file needs');
  });

  it('reads what the config of the project names, and nothing else', async () => {
    const files = {
      'src/App.tsx': PAGE.replace('<Out /> Log out', '<p>Log out</p>'),
      'old/A.tsx': PAGE,
    };
    const config = { 'verbaly.config.json': '{ "include": ["src/**/*.tsx"] }' };
    expect((await steps(app({ ...files, ...config }))).join('\n')).toContain(
      'has 2 texts in plain JSX',
    );
  });

  it('says nothing where there is none, or where another library has them in catalogs', async () => {
    expect((await steps(app({ 'src/App.tsx': 'export const a = 1;\n' }))).join()).not.toContain(
      'wrap',
    );
    const moving = app({ 'src/App.tsx': PAGE }, { i18next: '^27.0.0' });
    expect((await steps(moving)).join()).not.toContain('wrap');
  });
});

describe('init: a locale is written the way Intl reads it', () => {
  // Proved able to fail by taking the flags as typed: pt_BR.json lands and Intl rejects the name.
  it('writes pt-BR for pt_BR and says so, and leaves out a flag with no sure fix', async () => {
    const root = mkdtempSync(join(tmpdir(), 'verbaly-init-tag-'));
    const result = await init({ root, locales: ['pt_BR', 'x'] });
    expect(result.renamed).toEqual([{ from: 'pt_BR', to: 'pt-BR' }]);
    expect(result.refused).toEqual(['x']);
    expect(existsSync(join(root, 'locales', 'pt-BR.json'))).toBe(true);
    expect(existsSync(join(root, 'locales', 'pt_BR.json'))).toBe(false);
    expect(existsSync(join(root, 'locales', 'x.json'))).toBe(false);
    expect(readFileSync(join(root, result.configFile), 'utf8')).toContain("locales: ['pt-BR']");
  });

  // Proved able to fail by keeping both spellings: the config lists pt-BR twice.
  it('lists a locale once when two spellings of it were typed', async () => {
    const root = mkdtempSync(join(tmpdir(), 'verbaly-init-tag-'));
    const result = await init({ root, locales: ['pt_BR', 'pt-BR'] });
    expect(readFileSync(join(root, result.configFile), 'utf8')).toContain("locales: ['pt-BR'],");
  });

  it('refuses a source locale it cannot name, since there is no project without one', async () => {
    const root = mkdtempSync(join(tmpdir(), 'verbaly-init-tag-'));
    await expect(init({ root, sourceLocale: 'x' })).rejects.toThrow(/"x" is not a locale tag/);
  });
});

describe('the install line init prints', () => {
  it('is the one the README teaches, as dependencies, in the manager the project uses', async () => {
    const pnpm = makeRoot();
    writeFileSync(
      join(pnpm, 'package.json'),
      JSON.stringify({ dependencies: { next: '^16.0.0' } }),
    );
    writeFileSync(join(pnpm, 'pnpm-lock.yaml'), '');
    const fromPnpm = await init({ root: pnpm });
    expect(fromPnpm.next[0]).toBe('pnpm add verbaly @verbaly/next @verbaly/react');

    const npm = makeRoot();
    writeFileSync(join(npm, 'package.json'), JSON.stringify({ dependencies: { nuxt: '^4.0.0' } }));
    writeFileSync(join(npm, 'package-lock.json'), '{}');
    const fromNpm = await init({ root: npm });
    expect(fromNpm.next[0]).toBe('npm install verbaly @verbaly/nuxt @verbaly/vue');
  });

  it('takes the adapter of the UI library a bundler project declares, as that README does', async () => {
    const shapes: [Record<string, string>, string][] = [
      [{ vue: '^3.5.0', vite: '^8.0.0' }, 'pnpm add verbaly @verbaly/vue @verbaly/vite'],
      [{ react: '^19.0.0', vite: '^8.0.0' }, 'pnpm add verbaly @verbaly/react @verbaly/vite'],
      [{ svelte: '^5.0.0', vite: '^8.0.0' }, 'pnpm add verbaly @verbaly/svelte @verbaly/vite'],
      [
        { preact: '^11.0.0', webpack: '^5.0.0' },
        'pnpm add verbaly @verbaly/react @verbaly/unplugin',
      ],
      [{ vite: '^8.0.0' }, 'pnpm add verbaly @verbaly/vite'],
      // the Astro README installs no adapter: an island renders on the server with no provider
      [{ astro: '^7.0.0', react: '^19.0.0' }, 'pnpm add verbaly @verbaly/astro'],
      [
        { vue: '^3.5.0', '@verbaly/vue': '^0.80.0', vite: '^8.0.0' },
        'pnpm add verbaly @verbaly/vite',
      ],
    ];
    for (const [dependencies, line] of shapes) {
      const root = makeRoot();
      writeFileSync(join(root, 'package.json'), JSON.stringify({ dependencies }));
      writeFileSync(join(root, 'pnpm-lock.yaml'), '');
      expect((await init({ root })).next[0]).toBe(line);
    }
  });
});

describe('init: what it writes into the config is a string, whatever it holds', () => {
  it('writes a folder with an apostrophe as a config that loads', async () => {
    const root = makeRoot();
    await init({ root, dir: "l'app/locales" });
    const cfg = await loadConfig(root);
    expect(cfg.dir).toBe(join(root, "l'app/locales"));
  });
});

describe('init: what it tells a coding agent', () => {
  const SKILL = 'npx skills add verbaly-i18n/verbaly';
  const read = (root: string, file: string) => readFileSync(join(root, file), 'utf8');

  it('adds a section at the end of an AGENTS.md, with the folder and language of the project', async () => {
    const root = makeRoot();
    writeFileSync(join(root, 'AGENTS.md'), '# My app\n\nUse tabs.');
    const result = await init({ root, dir: 'i18n', sourceLocale: 'es' });
    expect(result.agents).toEqual(['AGENTS.md']);
    const text = read(root, 'AGENTS.md');
    expect(text.startsWith('# My app\n\nUse tabs.\n\n## Translations (Verbaly)\n\n- ')).toBe(true);
    expect(text).toContain('`i18n/es.json`');
    expect(text).toContain('A person approves drafts');
    expect(text).toContain('`npx verbaly import <file> --agent`');
    expect(text.endsWith('https://verbaly.dev/llms.txt\n')).toBe(true);
    // the file already says it, so the skill is not offered on top
    expect(result.next.join(' ')).not.toContain(SKILL);
  });

  it('adds it once, and leaves a file that already names Verbaly as it is', async () => {
    const root = makeRoot();
    writeFileSync(join(root, 'AGENTS.md'), '# My app\n');
    await init({ root });
    const once = read(root, 'AGENTS.md');
    const again = await init({ root });
    expect(again.agents).toEqual([]);
    expect(read(root, 'AGENTS.md')).toBe(once);
    expect(again.next.join(' ')).not.toContain(SKILL);

    const own = makeRoot();
    writeFileSync(join(own, 'AGENTS.md'), 'Texts go through verbaly.\n');
    expect((await init({ root: own })).agents).toEqual([]);
    expect(read(own, 'AGENTS.md')).toBe('Texts go through verbaly.\n');
  });

  it('writes in a CLAUDE.md too, unless it already sends its reader to AGENTS.md', async () => {
    const alone = makeRoot();
    writeFileSync(join(alone, 'CLAUDE.md'), '# Rules\n');
    expect((await init({ root: alone })).agents).toEqual(['CLAUDE.md']);

    const both = makeRoot();
    writeFileSync(join(both, 'AGENTS.md'), '# Rules\n');
    writeFileSync(join(both, 'CLAUDE.md'), '# Other rules\n');
    expect((await init({ root: both })).agents).toEqual(['AGENTS.md', 'CLAUDE.md']);

    const imported = makeRoot();
    writeFileSync(join(imported, 'AGENTS.md'), '# Rules\n');
    writeFileSync(join(imported, 'CLAUDE.md'), '@AGENTS.md\n');
    expect((await init({ root: imported })).agents).toEqual(['AGENTS.md']);
    expect(read(imported, 'CLAUDE.md')).toBe('@AGENTS.md\n');

    // one file under two names, as a link leaves it, gets one section
    const linked = makeRoot();
    writeFileSync(join(linked, 'AGENTS.md'), '# Rules\n');
    linkSync(join(linked, 'AGENTS.md'), join(linked, 'CLAUDE.md'));
    expect((await init({ root: linked })).agents).toEqual(['AGENTS.md']);
    expect(read(linked, 'CLAUDE.md').match(/## Translations/g)).toHaveLength(1);
  });

  it('creates no file where there is none, and names the skill last', async () => {
    const root = makeRoot();
    const result = await init({ root });
    expect(result.agents).toEqual([]);
    expect(result.next.at(-1)).toContain(SKILL);
    expect(existsSync(join(root, 'AGENTS.md'))).toBe(false);
    expect(existsSync(join(root, 'CLAUDE.md'))).toBe(false);
  });

  it('keeps the line endings of the file, and never touches one that is not UTF-8', async () => {
    const crlf = makeRoot();
    writeFileSync(join(crlf, 'AGENTS.md'), '# My app\r\n\r\nUse tabs.\r\n');
    await init({ root: crlf });
    expect(read(crlf, 'AGENTS.md')).not.toMatch(/[^\r]\n/);

    // what > writes in Windows PowerShell: UTF-8 at its end would garble the whole file
    const utf16 = makeRoot();
    const bytes = Buffer.from('\ufeff# My app\r\n', 'utf16le');
    writeFileSync(join(utf16, 'AGENTS.md'), bytes);
    const result = await init({ root: utf16 });
    expect(result.agents).toEqual([]);
    expect(readFileSync(join(utf16, 'AGENTS.md')).equals(bytes)).toBe(true);
    expect(result.next.at(-1)).toContain('AGENTS.md could not take the Verbaly section');
    expect(result.next.join(' ')).not.toContain(SKILL);
  });

  it('names a file it could not write, and still writes the other', async () => {
    const root = makeRoot();
    writeFileSync(join(root, 'AGENTS.md'), '# Rules\n');
    writeFileSync(join(root, 'CLAUDE.md'), '@AGENTS.md\n');
    const append = fs.appendFileSync;
    const spy = vi.spyOn(fs, 'appendFileSync').mockImplementation((file, text) => {
      if (String(file).endsWith('AGENTS.md')) throw new Error('EPERM');
      append(file, text);
    });
    syncBuiltinESMExports();
    try {
      const result = await init({ root });
      expect(result.agents).toEqual(['CLAUDE.md']);
      expect(result.next.at(-1)).toBe(
        'AGENTS.md could not take the Verbaly section (read-only, or not saved as UTF-8): fix that and run npx verbaly init again',
      );
    } finally {
      spy.mockRestore();
      syncBuiltinESMExports();
    }
  });

  it('takes a folder named AGENTS.md for no file at all', async () => {
    const root = makeRoot();
    mkdirSync(join(root, 'AGENTS.md'));
    const result = await init({ root });
    expect(result.created).toContain('locales/en.json');
    expect(result.agents).toEqual([]);
    expect(result.next.at(-1)).toContain(SKILL);
  });
});
