# Build, install and update XYPE IDE

The installer comes from the GitHub workflow `ide-installer`; nobody builds it by hand (ADR-0048). Only Windows x64 for now.

## Build

1. GitHub → Actions → **ide-installer** → **Run workflow**, or:

   ```powershell
   gh workflow run ide-installer.yml --ref master
   ```

2. It takes about 20 minutes. `build` makes the installer; `smoke` installs it on a second, fresh machine, starts it and checks that both XYPE extensions are active and that the Factory is first in the activity bar.
3. Artifacts, kept 14 days: `xype-ide-installer` (the installer and `SHA256SUMS`) and `xype-ide-smoke` (install log, IDE logs, `home.png`).

If `smoke` fails, open `home.png` and `logs/**/exthost.log` before you change anything.

## Install on a clean machine

A clean machine is a PC or virtual machine without VS Code, Node or this repository. Windows Sandbox works too, but only on Windows Pro.

1. Download `xype-ide-installer` and unzip it.
2. Compare the hash with `SHA256SUMS` and with the run's summary page:

   ```powershell
   Get-FileHash .\XYPE-IDE-Setup.exe -Algorithm SHA256
   ```

3. Start the installer. It is not signed, so SmartScreen warns: **More info → Run anyway**, only if the hash matched. The hash proves that the download is intact, not who built it: take the installer only from this repository's own workflow run. It installs for the current user, without administrator rights.

Check by hand what the runner cannot:

| Check | Expected |
|---|---|
| Start menu, taskbar, window title | "XYPE IDE" with the X icon |
| First start | The home page in XYPE Dark; no sign-in, no Copilot |
| Command palette → "Preferences: Color Theme" → XYPE Light | Readable; home follows |
| Extensions view: search for and install one | It comes from open-vsx.org; it updates only when you ask |
| Activity bar of a new profile | Factory first, then Explorer, Search, Source Control, Extensions; Ctrl+Shift+D opens Run and Debug and shows its icon |
| Extensions view: `@builtin xype` | XYPE AI and XYPE Home |
| Open a folder, close, start again | The project is listed on the home page, its unfinished jobs above it; a click on a job opens the project |
| VS Code on the same PC, if any | Its settings and extensions are untouched |
| The factory on a project ([factory-panel](factory-panel.md)) | A job runs with your own Claude Code, without Node.js installed on the machine |
| Uninstall from Windows settings | The program is gone; `%APPDATA%\XYPE IDE` and `%USERPROFILE%\.xype-ide` stay |

## Update upstream

Do it at least monthly, and at once for a Chromium or Electron security fix. Use only a tagged release of [microsoft/vscode](https://github.com/microsoft/vscode/releases).

1. On a branch, change `tag` and `commit` in `fork/upstream.json`:

   ```powershell
   gh api repos/microsoft/vscode/commits/<tag> --jq .sha
   ```

2. Fetch and patch it here. A patch or overlay key that no longer fits stops the script and names it:

   ```powershell
   node fork/scripts/prepare.mjs --reset
   ```

3. To repair a patch, change the file in `fork/vscode`, then write the diff of the files it touches back to the patch, under its reason. Strip trailing spaces.
4. Look for new parts with a closed licence in upstream's `package-lock.json` (or `pnpm-lock.yaml`) and add them to `fork/scripts/package-check.mjs`.
5. Run the workflow on the branch, then the checks above.

**The next update (after 1.143.x) crosses upstream's move from npm to pnpm**: the install step in the workflow becomes `pnpm ci`, `build/npm/dirs.ts` is gone (patch 02), and `@github/copilot-sdk` is now `@microsoft/copilot-sdk` (patch 02 and the package check).
