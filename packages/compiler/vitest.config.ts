import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import { SET_BY_AGENTS } from './src/util/agent.ts';

export default defineConfig({
  resolve: {
    alias: {
      verbaly: fileURLToPath(new URL('../core/src/index.ts', import.meta.url)),
    },
  },
  // conformance runs under vitest.dom.config.ts: node here, a DOM there, never both
  test: {
    testTimeout: 20000,
    // a shell that forces color would change every line the command prints here
    env: {
      FORCE_COLOR: '0',
      // and one an agent runs signs as the agent: a test that wants one says so itself
      ...Object.fromEntries(SET_BY_AGENTS.map((name) => [name, ''])),
    },
    exclude: [
      'test/conformance.test.ts',
      'test/journey.test.ts',
      '**/node_modules/**',
      '**/dist/**',
    ],
  },
});
