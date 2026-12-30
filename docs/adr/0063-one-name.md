# 0063 — One name, XYPE Factory, and the old settings come along

- Status: Proposed
- Date: 2026-12-30
- Deciders: project owner
- Brief reference: §2.7, §8.1
- Changes: ADR-0048 (names in the overlay, a sixth patch)

## Context and problem statement

The owner chose one name, XYPE Factory, instead of "XYPE IDE" and "xype-smart-ide" (2026-12-28). The IDE finds settings, sign-ins and extensions by its own name: renamed only on the surface, an upgraded program would start empty. The command `xype-factory` already belongs to the spine.

## Considered options

1. **New names everywhere; the installer moves the user's folders.**
2. New names on the surface, the old folders kept for ever.
3. The program itself moves the folders at its first start.

## Decision outcome

Chosen option: **1**.

| What | Name |
|---|---|
| Program, window, Start menu, installer | XYPE Factory, `XYPE-Factory-Setup.exe` |
| Settings; extensions; shared state | `%APPDATA%\XYPE Factory`; `~/.xype-factory`; `~/.xype-factory-shared` |
| Command that opens the IDE, address scheme | `xype`, `xype://` |
| Command line of the spine | `xype-factory`, as before |

- **The installer moves the three folders** before it installs a file. It moves all or none: when a program holds one of them, it puts the others back, says so and installs nothing; it also puts them back when the installation fails or is cancelled later. If a new folder exists already, it wins and the old one stays untouched.
- **What the old name left in Windows** goes: the program file, the command, shortcuts, file types, the address scheme. The installer refuses to run while either the old or the new program is open.
- **Kept on purpose**, because a change would lose data: the installer's `AppId` values (an upgrade stays an upgrade), the extensions' ids `xype.xype-ai` and `xype.xype-home` (their state and stored sign-in are kept by id), the setting names `xype.*`, the hub's database and metric names.
- **The repository's address** stays `xype-smart-ide` until its owner renames it on GitHub, which redirects the old one. Decisions and plans of the past keep the name they were written with.

Not chosen: 2 leaves the old name in every path a person or a log shows. 3 runs when another window or the command line may already have made a new, empty folder, and it would be a patch in the part of upstream that changes most.

### Consequences

- Good: settings, extensions and sign-ins come along with the upgrade.
- Bad: the check in CI moves marker files, not a real profile; that settings, extensions and sign-ins work after an upgrade is shown only by the owner's own one (slice 2.6).
- Bad: an icon pinned to the taskbar points to the old program and must be pinned again; Windows may ask once more which program opens a file type.
- Bad: an upgrade keeps the folder the program was installed in, also when that folder is called `XYPE IDE`.
- Bad: a return to an older installer starts without settings, until the folders are renamed back by hand.

### Confirmation

`fork.test.mjs` compares the installer's folders with `product.json` and looks for the old name in every tracked file, outside a short list. `upgrade-check.mjs` runs in `ide-installer` on a fresh machine with what the old program leaves: once with a folder in use, once free.
