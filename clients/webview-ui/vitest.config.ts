import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

// Component tests ask for a DOM themselves (`@vitest-environment jsdom`); the hub client is
// tested on Node's own fetch and sockets.
export default defineConfig({
  envDir: false,
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'page.test.ts'],
    environment: 'node',
    setupFiles: ['../../tools/vitest-network-guard.mjs'],
  },
});
