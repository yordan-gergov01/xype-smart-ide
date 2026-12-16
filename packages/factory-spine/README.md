# factory-spine

The spine of the XYPE software factory (ADR-0042): each job's state machine, its `job.json`, and the CLI `xype-factory`. Node 24 runs the TypeScript directly; there is no build step. Spec: [.claude/specs/factory-spine/spec.md](../../.claude/specs/factory-spine/spec.md).

## Public interface (`src/index.ts`)

| Export | What |
|---|---|
| `Spine` | `create(issue)`, `get(id)`, `list()`; `send(id, event)` for the spine's own events, `decide(id, event)` for a person's; each refuses the other's, and a refused event leaves the job as it was |
| `JobStore` | The storage seam; `FsJobStore` is the adapter, `MemoryJobStore` (in `src/testing/`) the fake; both pass `src/testing/job-store-contract.ts` |
| `FactoryEvent`, `actorOf` | Every event and who may send it (`spine` or `human`) |
| `Job`, `Stage`, `Status`, `RiskBand` | The job's shape; `job.json` is validated on every read |
| `Clock`, `systemClock` | The time seam |
| `FactoryError` and subclasses | Every refusal is typed |

## Files

`<project>/.factory/jobs/<id>/job.json` (git-ignored; at most 256 KiB, unknown fields refused). `.factory`, `jobs` and each job folder must be real folders and `job.json` a real file; a link is refused, never followed. Writes go to a new, uniquely named temporary file, then a rename (retried briefly when Windows holds the file); a job is validated before it is written. `job.lock` is held during each change; if a crash leaves it behind, the error names it and a person removes it. One broken job file makes `list` fail with its path, so it is fixed rather than hidden.

## CLI

```bash
node packages/factory-spine/src/cli.ts create 42 --root <project>
node packages/factory-spine/src/cli.ts list --root <project>
```

`approve-spec`, `request-spec-changes`, `mark-merged`, `resume` and `cancel` are human decisions and run only at an interactive terminal. That check catches mistakes; it is not a security boundary, because a pseudo-terminal fakes it and an agent with file access could edit `job.json`. Before any agent runs (slice 3.5), the pack's hooks and `--disallowedTools` block these commands and writes to `.factory/` for agents.

Exit codes: 0 ok, 1 refused or invalid, 2 usage. An unexpected system error (disk full, no access) prints its stack and also exits 1.

The `bin` entry points at TypeScript, which Node runs only outside `node_modules`; it works as a workspace link. Packaging for installs comes with the IDE (Phase 8).

## Tests

```bash
npm test -w factory-spine
```
