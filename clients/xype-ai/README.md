# xype-ai

The XYPE AI extension, built into the XYPE IDE: the Factory panel over the user's own Claude Code ([ADR-0050](../../docs/adr/0050-factory-panel.md), spec: [factory-panel](../../.claude/specs/factory-panel/spec.md)). It shows a project's jobs from `.factory/jobs/`, takes the person's decisions through the spine's own commands, and starts runs without a terminal: dialogs ask, the job's page shows what happens, and Stop and Recover are there ([ADR-0060](../../docs/adr/0060-runs-without-a-terminal.md)). It needs no hub. A job's page makes its documents readable with the panel's own small renderer (`src/factory/markdown.ts`), which hides and loads nothing; the original text is one click away. Its *Setup* view shows the Claude sign-in with the account's address, the project's settings and the model of each step, and changes them.

`XYPE: Open Dashboard` opens the team's dashboard (`clients/webview-ui`) in a tab ([ADR-0054](../../docs/adr/0054-dashboard-in-the-ide.md)). It asks the hub in the setting `xype.hub.url`; how to set it up is in [local-dev](../../docs/runbooks/local-dev.md).

`xype.factory.unfinished` answers the home page of [xype-home](../xype-home/README.md) with the unfinished jobs of one project's folder. `xype.factory.claude` answers it with the Claude sign-in in words, the account's address included. `unfinished` only reads, and only a project this extension ran in before, which means that the person trusted it.

| Folder | What |
|---|---|
| `src/extension/` | The extension host entry, the only code that imports `vscode` |
| `src/factory/` | What the panel shows and does, without `vscode`: board, actions, the job page, decisions |
| `src/dashboard/` | The dashboard's address, saved sign-in, page and connection, without `vscode` |
| `scripts/build-extension.mjs` | Bundles the entry to `dist/extension.cjs`, the factory's command line to `dist/xype-factory/` and the dashboard's page to `dist/dashboard/` |

```bash
npm run build -w xype-ai
npm test -w xype-ai
```

`F5` in this repository starts an Extension Development Host (`.vscode/launch.json`) after `npm run build`.
