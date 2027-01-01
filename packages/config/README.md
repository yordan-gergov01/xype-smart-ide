# xype-config

The one place for the values of XYPE's TypeScript code: limits, times, sizes, images and addresses (ADR-0059). Edit [`src/index.ts`](src/index.ts), run `npm test -w packages/config`, and build again.

| Group | What it holds |
|---|---|
| `PROJECT_DEFAULTS` | Models, turns and costs a new project starts with |
| `JOBS`, `GATE` | Rounds, the highest limits a project may set, the time of the checks |
| `BOX` | The closed box: images, registries, memory, times, what may come back |
| `CLAUDE`, `PROGRAMS`, `GITHUB` | Programs the spine starts |
| `INBOUND` | The size of what comes in from any source of work |
| `JIRA` | Jira Cloud: Atlassian's addresses, the limits of an answer and of trying again |
| `DOCUMENTS`, `PROJECT` | Sizes of documents, and what is read of a project |
| `WATCH`, `BROWSER`, `EXPLORER`, `RETRO` | The commands of these names, and the browser checks |
| `HUB`, `DASHBOARD`, `PANEL` | Reporting to the hub, the dashboard, the IDE's pages |

Elsewhere on purpose:

- **What a project decides**: its `.factory/config.json`, `box.json` and `risk.json`.
- **What an installation decides**: environment variables, read in the composition roots.
- **The hub**: `server/backend/core/settings.py` (environment) and `server/common_lib/tuning.py` (values).
- **Formats and contracts**: names of files and events, patterns, and limits the hub's API or database checks too. Changing one side alone breaks the other.
- **Security rules**: the stage guard's policy and `FIXED_DENY` are rules, not settings.
