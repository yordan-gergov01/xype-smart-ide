# xype-home

XYPE Factory's look and home page, built into the IDE next to [xype-ai](../xype-ai/README.md) (ADR-0048, ADR-0049). It is its own extension, so the Factory panel and the look change apart.

| Folder | What |
|---|---|
| `src/theme/` | XYPE Dark and XYPE Light, generated from `packages/design-tokens` over upstream's 2026 themes |
| `src/home/` | The home page: start actions, unfinished jobs and recent projects, without `vscode` |
| `src/extension/` | The extension host entry, the only code that imports `vscode` |
| `scripts/build-extension.mjs` | Writes `dist/` |

- The home page opens in an empty window and with **XYPE: Open Home**.
- Its jobs are the unfinished ones of the eight projects it lists, those that need a person first, at most ten per project. `xype-ai` reads them (`xype.factory.unfinished`), every 10 seconds while the page is visible, and only in a project that was opened and trusted in this IDE before. `.code-workspace` files, remote windows and network paths (`\\server\share`) are left out; a mapped network drive is read like any drive.
- It says whether the person is signed in to Claude and offers the next step; `xype-ai` knows it (`xype.factory.claude`), and the page asks every 2 seconds while it is visible.
- The IDE's default settings that an extension may set are in `configurationDefaults` (`package.json`); the others are patched in `fork/patches/`.
- The themes include upstream's built-in theme files, so they work inside XYPE Factory only, not in a stock VS Code development host.

```bash
npm run build -w xype-home
npm test -w xype-home
```
