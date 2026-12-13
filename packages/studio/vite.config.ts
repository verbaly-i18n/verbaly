import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { svelte, vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { defineConfig, type Plugin } from 'vite';

const FONTS = ['geist', 'outfit', 'jetbrains-mono'];

// the three are under the OFL, which travels with the files: a font without its licence cannot ship
function fontLicences(): Plugin {
  return {
    name: 'verbaly-studio:font-licences',
    generateBundle() {
      for (const font of FONTS) {
        const path = new URL(`node_modules/@fontsource-variable/${font}/LICENSE`, import.meta.url);
        this.emitFile({
          type: 'asset',
          fileName: `fonts/${font}-LICENSE.txt`,
          source: readFileSync(fileURLToPath(path), 'utf8'),
        });
      }
    },
  };
}

// the panel is one page served from a local port, so it ships as flat files with no base path
export default defineConfig({
  root: 'src/ui',
  plugins: [svelte({ preprocess: vitePreprocess(), configFile: false }), fontLicences()],
  build: {
    outDir: '../../dist/ui',
    emptyOutDir: true,
    target: 'es2022',
  },
});
