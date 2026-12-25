import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    // Measured where XYPE_COVERAGE is set (CI's whole suite); a part of the suite never reaches
    // it, so not whenever CI is set. The rule is 85% on core modules (rule 06). Code that only
    // runs in a child process (the stage guard, the browser checks) is not seen.
    coverage: {
      enabled: process.env.XYPE_COVERAGE !== undefined,
      include: ['src/**/*.ts'],
      exclude: ['src/testing/**', 'src/**/*.test.ts'],
      reporter: ['text-summary'],
      thresholds: { lines: 85, statements: 85, functions: 85, branches: 85 },
    },
    setupFiles: ['../../tools/vitest-network-guard.mjs'],
  },
});
