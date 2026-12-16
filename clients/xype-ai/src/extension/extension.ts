// The extension's entry, bundled to `dist/extension.cjs`. `src/extension/` is the only
// code that imports `vscode`. The Factory panel arrives in Phase 4 (docs/plan.md); until
// then the extension only activates. It is not enabled in untrusted workspaces
// (`capabilities` in package.json).

export function activate(): void {
  // Nothing to start yet.
}

export function deactivate(): void {
  // Nothing to stop yet.
}
