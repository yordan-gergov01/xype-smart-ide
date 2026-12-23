# xype-ai

The XYPE AI extension, built into the XYPE IDE: the Factory panel over the user's own Claude Code ([ADR-0050](../../docs/adr/0050-factory-panel.md), spec: [factory-panel](../../.claude/specs/factory-panel/spec.md)). It shows a project's jobs from `.factory/jobs/`, takes the person's decisions through the spine's own commands, and starts runs in a terminal. It needs no hub.

| Folder | What |
|---|---|
| `src/extension/` | The extension host entry, the only code that imports `vscode` |
| `src/factory/` | What the panel shows and does, without `vscode`: board, actions, the job page, decisions |
| `scripts/build-extension.mjs` | Bundles the entry to `dist/extension.cjs` and the factory's command line to `dist/xype-factory/` |

```bash
npm run build -w xype-ai
npm test -w xype-ai
```

`F5` in this repository starts an Extension Development Host (`.vscode/launch.json`) after `npm run build`.
