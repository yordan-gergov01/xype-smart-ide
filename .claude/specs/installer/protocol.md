# Installer: what was tried, and how it ended

Slice 2.6 of the [roadmap](../roadmap/slices.md), points 3.6 (1 to 13). How to build, install and update: [ide-build](../../../docs/runbooks/ide-build.md).

"Runner" is a fresh Windows machine in the workflow `ide-installer`; "PC" is a Windows 11 machine with 8 GB of memory that had XYPE IDE with a person's own settings. A line without a result was not tried: on 2026-12-31 the owner put the checks by hand (5, 9, 10, 11) and the first whole job (8) off until later.

| # | Check | Where | Pass when | Result |
|---|---|---|---|---|
| 1 | Built under the new name | Runner | `XYPE-Factory-Setup.exe` with its hash | Passed 2026-12-31: run 52896548474 on `9dce7ca`; the hash matched again on the PC |
| 2 | Fresh installation | Runner | Silent install ends with 0; the Start menu has the program | Passed for a machine with the leftovers of the old name (same run). A machine without them was not tried |
| 3 | Upgrade from XYPE IDE | Runner, PC | Nothing of the old name is left | Passed on both. The program stays in its old folder, as documented |
| 3a | Upgrade while the old settings are in use | Runner | Nothing is installed and nothing moved | Passed (same run) |
| 4 | A person's data kept | Runner, PC | Same settings file, extensions, recent projects, saved sign-in | PC: all 4610 files moved, the settings file has the same hash, the four extensions load from the new folder, the project opened again. The saved sign-in was not tried |
| 5 | Docker missing or stopped | PC | *Setup* says so and what to do | |
| 6 | Start | Runner, PC | Both XYPE extensions active, the Factory first | Passed on the runner. PC: both extensions active; on the first start the person's icon theme looked for its files in the old folder for about a second, then found them |
| 7 | A project opened | PC | Its jobs and settings are shown | Passed 2026-12-31: the owner opened the Factory view of this repository, with its job and the signed-in Claude account |
| 8 | The factory runs | PC | Slice 2.7: a whole job with the person's own Claude Code | |
| 9 | Dashboard | PC | Its views open against a hub on the same machine | |
| 10 | Errors | PC | A missing sign-in, project or hub is said in words, with a next step | |
| 11 | Recovery | PC | A run that was cut off can be recovered from the job's page | |
| 12 | Uninstall | Runner | Program, shortcut, registry entry and `PATH` entry are gone; settings stay | Passed 2026-12-31: run 52900862734 |
| 13 | Update | Runner | The installer over the same program ends with 0 and keeps marker files in the settings folders, the shortcut and the `PATH` entry | Passed 2026-12-31: the same run |

## State of the PC before the upgrade (2026-12-30)

XYPE IDE in a folder on another drive than Windows; 53 MB of settings, four extensions installed by the person (71 MB), one remembered project. The hash of the settings file and the names of the extensions were noted for the comparison.
