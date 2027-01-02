import { defineConfig } from 'tsdown';

export default defineConfig([
  {
    // dual: next.config.ts is often transpiled to CJS, so the ESM compiler is reached via import()
    entry: { index: 'src/index.ts' },
    format: ['esm', 'cjs'],
    dts: true,
    fixedExtension: false,
    clean: true,
  },
  {
    // not `client`: Next 15.0 takes next/dist/client in a path for a file of its own
    entry: { server: 'src/server.ts', shared: 'src/shared.ts', 'use-client': 'src/use-client.ts' },
    format: ['esm'],
    dts: true,
    fixedExtension: false,
    clean: false,
    // a consumer-resolved bundler alias
    deps: { neverBundle: ['virtual:verbaly', 'virtual:verbaly/server'] },
  },
  {
    // no dts: the runtime is module.exports = fn, declared by the hand-written loader.d.cts
    entry: { loader: 'src/loader.ts' },
    format: ['cjs'],
    dts: false,
    fixedExtension: false,
    clean: false,
  },
]);
