import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { svelte, vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vite';

const PACKAGE = /^(.*\/node_modules\/((?:@[^/]+\/)?[^/]+))\//;

// whoever's code or font goes inside asks for its license beside it, so the bundle says whose it is
function licenses(): Plugin {
  return {
    name: 'verbaly-studio:licenses',
    generateBundle(_, bundle) {
      const inside = new Map<string, string>();
      for (const chunk of Object.values(bundle)) {
        if (chunk.type !== 'chunk') continue;
        for (const id of Object.keys(chunk.modules)) {
          const [, dir, name] = PACKAGE.exec(id.replaceAll('\\', '/')) ?? [];
          if (dir && name) inside.set(name, dir);
        }
      }
      for (const [name, dir] of inside) {
        const file = readdirSync(dir).find((entry) => /^licen[cs]e/i.test(entry));
        if (!file) this.error(`${name} goes inside the panel and brings no license file`);
        this.emitFile({
          type: 'asset',
          fileName: `licenses/${name.replace('@', '').replace('/', '-')}.txt`,
          source: readFileSync(join(dir, file), 'utf8'),
        });
      }
    },
  };
}

// keys, values and commands are drawn in this font, and those are written in Latin
const DROPPED = /@font-face\s*\{[^}]*jetbrains-mono-(?:cyrillic|greek|vietnamese|extra)[^}]*\}/g;

function latinMono(): Plugin {
  return {
    name: 'verbaly-studio:latin-mono',
    enforce: 'pre',
    transform(code, id) {
      if (!/jetbrains-mono\/index\.css/.test(id.replaceAll('\\', '/'))) return;
      return { code: code.replace(DROPPED, ''), map: null };
    },
  };
}

// the panel is one page served from a local port, so it ships as flat files with no base path
export default defineConfig({
  root: 'src/ui',
  plugins: [svelte({ preprocess: vitePreprocess(), configFile: false }), latinMono(), licenses()],
  build: {
    outDir: '../../dist/ui',
    emptyOutDir: true,
    target: 'es2022',
  },
});
