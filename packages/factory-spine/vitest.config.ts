import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Many tests start real processes or git, which is slow on a busy Windows machine.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    setupFiles: ['../../tools/vitest-network-guard.mjs'],
  },
});
