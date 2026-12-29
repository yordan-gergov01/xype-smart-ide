import { defineConfig } from 'vitest/config';

// The tests that need a real Docker: `npm run test:box`. Not a part of `npm test`, which also
// runs in a box of the factory, where there is no Docker.
export default defineConfig({
  test: {
    include: ['src/**/*.box-test.ts'],
    environment: 'node',
    maxWorkers: 2,
    testTimeout: 120_000,
    hookTimeout: 300_000,
    setupFiles: ['../../tools/vitest-network-guard.mjs'],
  },
});
