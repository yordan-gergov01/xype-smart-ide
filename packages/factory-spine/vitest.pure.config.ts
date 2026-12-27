import { defineConfig } from 'vitest/config';

import base from './vitest.config.ts';

/** The spine's decisions without processes, git or files: fast enough to run per mutant. */
const PURE = [
  'transitions',
  'transitions.property',
  'risk',
  'reach',
  'escape-hatches',
  'review-docs',
];

export default defineConfig({
  root: import.meta.dirname,
  test: { ...base.test, include: PURE.map((name) => `src/${name}.test.ts`) },
});
