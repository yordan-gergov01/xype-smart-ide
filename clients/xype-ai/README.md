# xype-ai

The XYPE AI extension, built into the XYPE IDE: the Factory panel over the user's own Claude Code (Phase 4, [docs/plan.md](../../docs/plan.md)). For now it is a shell that only activates.

| Folder | What |
|---|---|
| `src/extension/` | The extension host entry, the only code that imports `vscode` |
| `scripts/build-extension.mjs` | Bundles the entry to `dist/extension.cjs` |

```bash
npm run build -w xype-ai
```

`F5` in this repository starts an Extension Development Host (`.vscode/launch.json`) after `npm run build`.
