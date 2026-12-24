import { join } from 'node:path';
import { build, type Rolldown } from 'vite';
import { beforeAll, describe, expect, it } from 'vitest';

const studio = join(import.meta.dirname, '..', '..');
// it builds the panel for real, and a cold machine takes its time
const BUILD_TIMEOUT = 60_000;

describe('what the panel carries of others', () => {
  let built: Rolldown.RolldownOutput;
  beforeAll(async () => {
    built = (await build({
      configFile: join(studio, 'vite.config.ts'),
      root: join(studio, 'src', 'ui'),
      logLevel: 'silent',
      build: { write: false, emptyOutDir: false },
    })) as Rolldown.RolldownOutput;
  }, BUILD_TIMEOUT);

  // Proved able to fail by naming only the fonts: Svelte went out inside the bundle with no notice.
  it('brings the license of every package inside it, and of no other', () => {
    const inside = new Set<string>();
    for (const chunk of built.output) {
      if (chunk.type !== 'chunk') continue;
      for (const id of Object.keys(chunk.modules)) {
        const path = id.replaceAll('\\', '/').split('/node_modules/');
        if (path.length === 1) continue;
        const [first = '', second = ''] = path.at(-1)!.split('/');
        inside.add(first.startsWith('@') ? `${first.slice(1)}-${second}` : first);
      }
    }
    const texts = new Map(
      built.output.flatMap((file) =>
        file.type === 'asset' && file.fileName.startsWith('licenses/')
          ? [[file.fileName.slice('licenses/'.length, -'.txt'.length), String(file.source)]]
          : [],
      ),
    );
    expect([...texts.keys()].sort()).toEqual([...inside].sort());
    expect(texts.get('svelte')).toContain('Permission is hereby granted, free of charge');
    expect(texts.get('fontsource-variable-geist')).toContain('SIL OPEN FONT LICENSE');
  });

  // 28.6 KB of a package of 300: letters no key, value or command of a project is written in
  it('has the font of the code in Latin alone, and the one of the texts in every script', () => {
    const files = built.output.map(({ fileName }) => fileName).join(' ');
    const css = built.output
      .flatMap((file) =>
        file.type === 'asset' && file.fileName.endsWith('.css') ? [String(file.source)] : [],
      )
      .join('');
    expect(files).toContain('jetbrains-mono-latin-wght');
    expect(files).toContain('geist-cyrillic-wght');
    const mono = css.match(/@font-face\{[^}]*JetBrains[^}]*\}/g)!;
    expect(mono).toHaveLength(2);
    expect(files).not.toMatch(/jetbrains-mono-(?!latin)/);
  });
});
