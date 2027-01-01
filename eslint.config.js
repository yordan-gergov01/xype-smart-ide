import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

// Size and complexity limits from .claude/rules/02-code-quality.md.
/** @type {import('eslint').Linter.RulesRecord} */
const limits = {
  complexity: ['error', 10],
  'max-lines': ['error', { max: 500, skipBlankLines: false, skipComments: false }],
  'max-lines-per-function': ['error', { max: 50, skipBlankLines: true, skipComments: true }],
  'no-console': 'error',
};

// Import rules of the client packages (rule 03, ADR-0008); flat config replaces a rule
// per block, so the blocks below share these.
const CROSS_FOLDER = {
  group: ['../*'],
  message: "Import across folders through the package's alias (@/ or #spine/).",
};
const FAKES = { group: ['**/testing/*'], message: 'Fakes are for tests only (rule 03).' };
const HUB_ADAPTER = {
  group: [
    '**/http-hub.ts',
    '**/hub-relay.ts',
    '**/message-hub.ts',
    '**/remembering-hub.ts',
    '**/token-session.ts',
  ],
  message: 'Only a host builds the hub adapter; use the Hub interface.',
};
const SOURCES = {
  group: ['**/*-source.ts', '**/jira-board.ts'],
  message:
    'Only cli-wiring.ts builds a source of work or a board; use InboundSource, TicketBoard (ADR-0065).',
};
// All a source may import: no agent, job, orchestrator or program of its own is in it.
const BEYOND_A_SOURCE = {
  regex:
    '^(?!(?:xype-config|#spine/(?:errors|fields|gh-cli|inbound|issues|jira-api|jira-shapes|tracker)\\.ts)$)',
  message: 'A source only tells what waits and starts nothing (ADR-0065).',
};
const VSCODE_BAN = {
  name: 'vscode',
  message: 'Only src/extension imports vscode, so the rest stays testable without it.',
};

export default tseslint.config(
  {
    ignores: [
      '**/node_modules',
      '**/dist',
      '**/coverage',
      'server',
      'fork/vscode',
      'fork/VSCode-*',
      // Copies of the repository: other sessions' worktrees and mutation testing's sandbox.
      '.claude/worktrees',
      '.stryker-tmp',
    ],
  },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [js.configs.recommended, ...tseslint.configs.strictTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: limits,
  },
  {
    files: ['**/*.{js,mjs}'],
    extends: [js.configs.recommended],
    languageOptions: { globals: globals.node },
    rules: limits,
  },
  {
    // Claude Code hooks talk to the harness through stdout and stderr.
    files: ['.claude/hooks/**/*.mjs'],
    rules: { 'no-console': 'off' },
  },
  {
    // Module boundaries (rule 03, ADR-0008): code outside a folder is imported through
    // the `@/` alias, never by climbing out with `../`.
    files: ['clients/*/src/**/*.{ts,tsx}', 'packages/*/src/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [VSCODE_BAN],
          patterns: [CROSS_FOLDER, FAKES],
        },
      ],
    },
  },
  {
    // Sources of work and what the spine does with them stay apart (ADR-0065).
    files: ['packages/factory-spine/src/**/*.ts'],
    ignores: ['packages/factory-spine/src/cli-wiring.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [VSCODE_BAN], patterns: [CROSS_FOLDER, FAKES, SOURCES] },
      ],
    },
  },
  {
    files: ['packages/factory-spine/src/**/*-source.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [VSCODE_BAN], patterns: [CROSS_FOLDER, FAKES, BEYOND_A_SOURCE] },
      ],
    },
  },
  {
    // Tests and the fakes themselves may use the fakes.
    files: [
      'clients/*/src/**/*.test.{ts,tsx}',
      'clients/*/src/**/testing/**',
      'packages/*/src/**/*.{test,box-test}.ts',
      'packages/*/src/**/testing/**',
    ],
    rules: {
      'no-restricted-imports': ['error', { paths: [VSCODE_BAN], patterns: [CROSS_FOLDER] }],
    },
  },
  {
    // The dashboard's views know the hub by its interface only (ADR-0051).
    files: ['clients/webview-ui/src/{live,ui,views}/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        { paths: [VSCODE_BAN], patterns: [CROSS_FOLDER, FAKES, HUB_ADAPTER] },
      ],
    },
  },
  {
    // The extension host is the only code that may import `vscode`.
    files: ['clients/*/src/extension/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [CROSS_FOLDER, FAKES] }],
    },
  },
  {
    // Its tests may use the fakes, as everywhere.
    files: ['clients/*/src/extension/**/*.test.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: [CROSS_FOLDER] }] },
  },
  {
    files: ['**/*.test.{ts,tsx,mjs}'],
    rules: { 'max-lines-per-function': 'off' },
  },
);
