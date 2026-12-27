import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { transformSource } from '../src/emit/plugin';
import { MessageRegistry } from '../src/scan/registry';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

// the first example a reader runs is a claim the compiler can check: same key, same params
describe('the example the READMEs open with', () => {
  for (const file of ['README.md', 'packages/core/README.md']) {
    it(`${file} shows the key and the params the compiler writes`, () => {
      const text = readFileSync(join(repo, file), 'utf8');
      const written = /^(t`.+`);/m.exec(text)?.[1];
      const [, key, params] = /^t\('([\w-]{8})', \{ ([\w, ]+) \}\);/m.exec(text) ?? [];
      expect(written, 'the tagged template the example starts from').toBeDefined();
      expect(key, 'the call the example says the compiler writes').toBeDefined();
      const { messages, result } = transformSource(
        `${written};`,
        join(repo, 'app.ts'),
        new MessageRegistry(),
      );
      expect(Object.keys(messages)).toEqual([key]);
      for (const name of (params ?? '').split(', ')) {
        expect(result?.code).toContain(`"${name}": ${name}`);
      }
    });
  }
});

// a README naming the verbaly command installs the package that provides it, or npx finds nothing
describe('the install line of every README', () => {
  // init installs what the project lacks, so a README may teach that alone
  const INIT = '```bash\nnpx @verbaly/compiler init';
  const byHand = (text: string) => /```bash\n([^`]*?pnpm add [^`]*?)```/.exec(text)?.[1];
  const readmes = [
    'README.md',
    ...readdirSync(join(repo, 'packages')).map((p) => `packages/${p}/README.md`),
  ];
  for (const file of readmes.filter(
    (f) => existsSync(join(repo, f)) && f !== 'packages/compiler/README.md',
  )) {
    it(`${file} installs @verbaly/compiler when it names npx verbaly`, () => {
      const text = readFileSync(join(repo, file), 'utf8');
      if (!text.includes('npx verbaly ')) return;
      const install = byHand(text);
      if (install === undefined) return expect(text).toContain(INIT);
      expect(install).toContain('@verbaly/compiler');
    });

    // Proved able to fail on the 0.79.0 Svelte and SvelteKit READMEs, which a first try followed
    it(`${file} installs what generates verbaly/app, and the CLI, when its code imports it`, () => {
      const text = readFileSync(join(repo, file), 'utf8');
      if (!text.includes("from 'verbaly/app'")) return;
      const install = byHand(text);
      if (install === undefined) return expect(text).toContain(INIT);
      expect(install).toMatch(/@verbaly\/(?:vite|unplugin|next|nuxt|astro)\b/);
      expect(install).toContain('@verbaly/compiler');
      expect(install).toMatch(/pnpm add verbaly /);
    });
  }
});

// npm shows no Scorecard and no peer range: the README of each package is where they live
describe('the badges of every package README', () => {
  const ci = 'https://img.shields.io/github/actions/workflow/status/verbaly-i18n/verbaly/ci.yml?';

  // CI is the state of the repository: its badge lives on the root README, never on an npm page
  it('the repository README carries the CI badge', () => {
    expect(readFileSync(join(repo, 'README.md'), 'utf8')).toContain(ci);
  });

  // with no version in its url the Socket badge reads the latest one, so no release edits it
  it('the repository README names no version in its Socket badge', () => {
    const text = readFileSync(join(repo, 'README.md'), 'utf8');
    expect(text).toContain('https://badge.socket.dev/npm/package/verbaly"');
    expect(text).not.toMatch(/badge\.socket\.dev\/npm\/package\/verbaly\/\d/);
  });

  for (const folder of readdirSync(join(repo, 'packages'))) {
    const text = readFileSync(join(repo, 'packages', folder, 'README.md'), 'utf8');
    const pkg = JSON.parse(
      readFileSync(join(repo, 'packages', folder, 'package.json'), 'utf8'),
    ) as {
      name: string;
      dependencies?: Record<string, string>;
      peerDependencies?: Record<string, string>;
      engines?: { node?: string };
    };

    it(`${folder} carries the family row in order, each badge naming its own package`, () => {
      const family = [
        `https://img.shields.io/npm/v/${pkg.name}?`,
        'https://api.scorecard.dev/projects/github.com/verbaly-i18n/verbaly/badge',
        `https://www.npmjs.com/package/${pkg.name}#provenance`,
        `https://img.shields.io/npm/l/${pkg.name}?`,
      ];
      expect(family.filter((url) => !text.includes(url))).toEqual([]);
      const order = family.map((url) => text.indexOf(url));
      expect(order).toEqual([...order].sort((a, b) => a - b));
    });

    it(`${folder} leaves the CI badge to the repository README`, () => {
      expect(text).not.toContain(ci);
    });

    // a badge shields fills from the registry reads this package, and a written one is true of it
    it(`${folder} states only what its package.json says`, () => {
      const peers = [...text.matchAll(/npm\/dependency-version\/(.+?)\/peer\/(.+?)\?/g)];
      for (const [, name, peer] of peers) {
        expect(name).toBe(pkg.name);
        expect(Object.keys(pkg.peerDependencies ?? {})).toContain(peer);
      }
      for (const [, name] of text.matchAll(/img\.shields\.io\/node\/v\/(.+?)\?/g)) {
        expect(name).toBe(pkg.name);
        expect(pkg.engines?.node).toBeDefined();
      }
      if (text.includes('badge/dependencies-0-')) {
        expect(Object.keys(pkg.dependencies ?? {})).toEqual([]);
      }
    });

    // npm cannot swap an image by its theme: one logo that reads on its white and its dark page
    it(`${folder} opens with the logo for both of npm's themes, a line below the tabs`, () => {
      const logos = [...text.matchAll(/<img src="([^"]+)" alt="Verbaly"/g)].map(([, src]) => src);
      expect(logos).toEqual([
        'https://raw.githubusercontent.com/verbaly-i18n/verbaly/develop/assets/lockup-npm.svg',
      ]);
      expect(text).toMatch(
        /^<p align="center">\r?\n {2}<br \/>\r?\n {2}<img src="[^"]+" alt="Verbaly"/,
      );
      expect(existsSync(join(repo, 'assets', 'lockup-npm.svg'))).toBe(true);
    });
  }
});

// npx fetches the package named after the bin when none is installed: verbaly-studio is not ours
describe('the packages a line with npx asks npm for', () => {
  const packages = readdirSync(join(repo, 'packages'));
  const ours = packages.map((p) => {
    const file = join(repo, 'packages', p, 'package.json');
    return (JSON.parse(readFileSync(file, 'utf8')) as { name: string }).name;
  });
  // third-party CLIs whose package carries the name of their bin
  const theirs = ['astro', 'nuxi', 'skills'];
  const shipped = [
    'README.md',
    'skills/verbaly/README.md',
    'skills/verbaly/SKILL.md',
    'plugins/verbaly/README.md',
    'plugins/verbaly/SKILL.md',
    ...readdirSync(join(repo, 'skills/verbaly/references')).flatMap((f) => [
      `skills/verbaly/references/${f}`,
      `plugins/verbaly/references/${f}`,
    ]),
    ...packages.flatMap((p) => [
      `packages/${p}/README.md`,
      ...readdirSync(join(repo, 'packages', p, 'src'), { recursive: true, encoding: 'utf8' })
        .filter((f) => /\.(ts|svelte|css)$/.test(f))
        .map((f) => `packages/${p}/src/${f.replaceAll('\\', '/')}`),
    ]),
  ];

  it('names only a package we publish or the CLI it means, never a bare bin', () => {
    const runs = /\b(?:npx|pnpm dlx|bunx|yarn dlx)\s+(?:--?[a-z-]+\s+)*((?:@[\w-]+\/)?[\w-]+)/g;
    const named = new Set<string>();
    const strays: string[] = [];
    for (const file of shipped) {
      for (const [, name] of readFileSync(join(repo, file), 'utf8').matchAll(runs)) {
        named.add(name!);
        if (![...ours, ...theirs].includes(name!)) strays.push(`${file}: npx ${name}`);
      }
    }
    expect(named.has('verbaly'), 'the scan reads the lines it guards').toBe(true);
    expect(strays).toEqual([]);
  });
});
