---
paths:
  - "clients/**/*.{ts,tsx}"
  - "packages/**/*.{ts,tsx}"
---

# 05 — TypeScript and React

## TypeScript
- Do keep `strict: true`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`. Never use `any`; use `unknown` and narrow.
- Do define module interfaces as `interface` and export them from the package entry point only.
- Do use `readonly` for data that is not mutated; prefer discriminated unions over boolean flags.
- TypeScript is pinned to 6.0.x until typescript-eslint supports 7 (ADR-0008).
- Do use npm only (workspaces, exact versions, `npm ci`). Never add pnpm or yarn files.

## React + Vite (the dashboard)
- Do follow the template_web layout: `src/features/<feature>/`, `src/components/{ui,layout}/`, `src/lib/`, `src/utils/`, `src/config/`, `src/types/`, `src/providers/`, `src/pages/`, `src/routes/`; cross-folder imports through the `@/` alias.
- Never import one feature from another; pages compose features. Shared code never imports features, pages or routes (ESLint `no-restricted-imports` in the client's config, as in template_web).
- Do use function components and hooks; keep components small and presentational, logic in hooks.
- Do take all colors, fonts, radius and spacing from `packages/design-tokens`. Never hard-code brand values.
- Do make UI keyboard-first and accessible (labels, focus order, contrast).

## VS Code extension (`clients/xype-ai`)
- Do import `vscode` only in `src/extension/`; everything else tests without it (ESLint).
- Do keep long work (spawning the spine, reading job files) off the extension host's hot path.
- Do communicate with webviews only through typed messages (one shared message type module).
- Never approve a spec or merge without an explicit user action in the UI.

## Spine (`packages/factory-spine`)
- Do spawn `claude` only through the runner seam; tests use the fake runner (ADR-0041).
- Do write `job.json` atomically (temporary file, then rename); nothing else writes it (ADR-0042).
- Do validate every agent output file before the spine acts on it.

## Testing
- vitest for unit tests; Playwright for UI e2e.
