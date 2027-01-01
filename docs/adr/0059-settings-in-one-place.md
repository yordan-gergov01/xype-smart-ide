# 0059 — The values of the code in one place

- Status: Proposed
- Date: 2026-12-29
- Deciders: project owner
- Brief reference: §7.1, §7.3

## Context and problem statement

About 180 limits, times, sizes, images and addresses stood as constants in the modules that use them. Whoever wanted to change one had to know the module, and values that belong together (the life of a box and the longest run of the checks) could drift apart unseen. The owner asked for one place on 2026-12-28.

## Considered options

1. **A package of typed constants, `packages/config`, and one Python module for the hub.**
2. A JSON or YAML file read when the program starts.
3. Environment variables for all of them.

## Decision outcome

Chosen option: **1**.

- `packages/config` (`xype-config`; since ADR-0069 its `screens.ts` holds the values of the dashboard and the panel, `index.ts` all others) has no dependencies and imports nothing; every TypeScript package and client may import it. Its groups are frozen, and a page is shipped only the groups it reads.
- `server/common_lib/tuning.py` is the same for the hub. Environment settings stay as ADR-0010 has them.
- A test checks what has to fit together.
- Not moved: what a project decides (`.factory/`), formats and names, limits both sides of the event API check, and the rules of the stage guard. A rule of security is no setting.

### Consequences

- Good: one file to read and to change; the compiler finds a wrong name; relations between values are tested.
- Good: no file is read at run time, so an agent or a project cannot change a limit of the factory.
- Bad: a change needs a new build. What people change per project already is in `.factory/config.json`.
- Bad: a module's limits stand no longer next to its code; the comments moved with them.

### Confirmation

`packages/config/src/index.test.ts`; the move was checked by comparing each value with the one before it.
