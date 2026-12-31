import { fileURLToPath } from 'node:url';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // the store is written with runes, so its tests need the compiler that reads them
  plugins: [svelte({ configFile: false })],
  test: { testTimeout: 20000, hookTimeout: 20000 },
  resolve: {
    // the build of Svelte a browser gets: the server one has no reactivity to test
    conditions: ['browser'],
    alias: {
      '@verbaly/compiler': fileURLToPath(new URL('../compiler/src/index.ts', import.meta.url)),
      verbaly: fileURLToPath(new URL('../core/src/index.ts', import.meta.url)),
    },
  },
});
