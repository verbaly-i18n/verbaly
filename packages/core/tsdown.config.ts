import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: ['src/index.ts', 'src/devtools.ts'],
  format: ['esm', 'cjs'],
  // a file per module: a bundler that keeps files whole ships only the ones a page uses
  unbundle: true,
  dts: true,
  fixedExtension: false,
  clean: true,
});
