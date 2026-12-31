# fork

Turns a pinned Code-OSS release into XYPE Factory (ADR-0048). Limited to branding, UX simplification and bundling; the Factory UI lives in `clients/`.

| Path | What |
|---|---|
| `upstream.json` | The pinned tag and commit |
| `patches/` | Our changes to upstream, applied in name order; each file starts with its reason |
| `product.json` | The overlay on upstream's `product.json`; `null` removes a key |
| `extensions.json` | The extensions built into the IDE |
| `scripts/prepare.mjs` | Fetch, patch, overlay, icons |
| `scripts/finish-package.mjs` | Adds the extensions to the packaged app and refuses one that may not be shipped |
| `scripts/smoke.mjs` | Starts an installed IDE and checks its extensions |
| `scripts/upgrade-check.mjs` | Checks on a CI runner that the installer takes over from the old name, XYPE IDE (ADR-0063), and that an update and a removal keep the person's folders |

`vscode/` and `VSCode-win32-x64/` are generated and git-ignored; never edit them to change the product.

- Never change the `win32*AppId` values: Windows would treat the next installer as another program.
- An extension's `package.json` needs a `files` list and no runtime `dependencies`; bundling stops if its manifest names a file it would not ship.

Build, install and update: [docs/runbooks/ide-build.md](../docs/runbooks/ide-build.md).

```bash
node --test fork/scripts/fork.test.mjs
node fork/scripts/prepare.mjs   # Windows; about 1 GB in fork/vscode
```
