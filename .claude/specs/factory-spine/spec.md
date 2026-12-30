# Spec: factory spine, slice 3.3 (state machine, `job.json`, CLI)

Brief §2.2, §3; ADR-0042. Scope is this slice only: no runner (3.4), no pack or `init` (3.5), no gate script or risk rules (3.6), no events to the hub (5.2). The job's `history` stands in for events until then.

## Package

`packages/factory-spine`, TypeScript run directly by Node 24 (type stripping, no build step), tests with vitest 5.1.0 (already pinned in `xype-ai`). No new runtime dependency: `job.json` is validated by a hand-written guard. Internal imports use the subpath alias `#spine/*`.

## Job

```ts
type Stage = 'intake' | 'spec' | 'spec-approval' | 'tests' | 'build' | 'gate' | 'review' | 'risk' | 'pr' | 'merge' | 'verify';
type Status = 'active' | 'waiting-human' | 'needs-human' | 'done' | 'rejected';
type RiskBand = 'low' | 'medium' | 'high';

interface Job {
  schemaVersion: 1;
  id: string;            // `issue-<n>`; also the branch `factory/<id>`
  issue: number;
  stage: Stage;
  status: Status;
  reviewRound: number;   // 0 before the first review, at most 2
  riskBand: RiskBand | null;
  createdAt: string;     // ISO 8601, UTC
  updatedAt: string;
  history: readonly HistoryEntry[]; // { at, event, actor, from: Stage, to: Stage, status }
}
```

`verify` is reached since slice 7.1 (spec `verifier`).

## Transitions

Every event names who may send it. `spine` events come from the orchestrator's code (later slices); `human` events only from a person.

| From (stage / status) | Event | Actor | To |
|---|---|---|---|
| intake / active | `intake.accepted` | spine | spec / active |
| intake / active | `intake.needs-info` | spine | intake / needs-human |
| intake / active | `intake.rejected` | spine | intake / rejected |
| spec / active | `spec.written` | spine | spec-approval / waiting-human |
| spec-approval / waiting-human | `spec.approved` | human | tests / active |
| spec-approval / waiting-human | `spec.changes-requested` | human | spec / active |
| tests / active | `tests.written` | spine | build / active |
| build / active | `build.done` | spine | gate / active |
| build / active | `build.disputed` | spine | tests / active the first time since the approval, then build / needs-human |
| gate / active | `gate.passed` | spine | review / active, round + 1 |
| gate / active | `gate.failed` | spine | build / active |
| review / active | `review.passed` | spine | risk / active |
| review / active | `review.changes` | spine | build / active if round < 2, else review / needs-human |
| review / active | `review.tests-weak` | spine | tests / active if round < 2, else review / needs-human |
| risk / active | `risk.assessed` (band) | spine | pr / active; the band may only rise |
| pr / active | `pr.opened` | spine | merge / waiting-human |
| merge / waiting-human | `spec.changes-requested` | human | spec / active; the bands stay; also from pr / active |
| merge / waiting-human | `merge.done` | human | verify / active; its events are in the spec `verifier` |
| any / active | `stage.failed` | spine | same stage / needs-human |
| any / active | `limit.reached` | spine | same stage / needs-human |
| any / needs-human after `limit.reached` | `limit.raised` | human | same stage / active |
| build / active after `gate.failed` | `checks.again` | human | gate / active |
| any / needs-human, but not after `limit.reached` | `resume` | human | same stage / active; after the last review round build, or tests when a test was found wanting |
| any not done or rejected, except verify | `cancel` | human | same stage / rejected |

`applyEvent(job, event, by, now)` also refuses an event from the wrong sender: `Spine.send` sends as the spine, `Spine.decide` as a person. Everything else is refused with `TransitionRefusedError` (job id, stage, status, event), and the job is not written. That covers a review without a passed gate, a merge before the PR, a lowered risk band and a third review round. Evidence completeness is checked by the `pr` step before it sends `pr.opened` (orchestrator spec).

## Store

`JobStore` (interface) with `create`, `get`, `list` and `update(id, fn)`. Adapters: the file store and an in-memory fake; one contract suite runs against both.

- Layout: `<root>/.factory/jobs/<id>/job.json`; `.factory/jobs/` is git-ignored.
- **Single writer**: `update` takes an exclusive lock file (`job.lock`, created with `wx`) around read, transition and write, so two CLI processes cannot fork a job. A leftover lock is reported with its path; the person removes it.
- **Atomic write**: create a new, uniquely named temporary file in the same folder (exclusive create, so never through a planted link), then rename. On Windows, a rename that fails with `EPERM`, `EBUSY` or `EACCES` is retried a few times with a short delay.
- **Validation**: every read and every write checks the whole shape, `schemaVersion`, ISO times, known events and no unknown fields, at most 256 KiB; a broken file raises `JobFileInvalidError`, and a file holding another job's id is refused.
- **No links**: `.factory`, `jobs`, the job folder and `job.json` must be real; a link raises `UnsafePathError`.
- **Ids**: `issue-<n>` with `n` a positive integer; any other id is refused before it touches the file system (it becomes a path and a branch name).
- A `Clock` seam gives the time, so tests control it.

## CLI `xype-factory`

`create <issue>`, `show <id>`, `list`, and the human events: `approve-spec <id>`, `request-spec-changes <id>`, `mark-merged <id>`, `resume <id>`, `cancel <id>`. `--root <dir>` picks the project (default: the current folder). Exit codes: 0 ok, 1 refused or invalid, 2 usage.

Human events require an interactive terminal (stdin and stdout are TTYs). This catches mistakes only: a pseudo-terminal fakes it, and an agent that can write `.factory/` could edit `job.json`. The pack's stage guard (slice 3.5a) refuses these commands and writes to `.factory/` for agents; its shell matching is best effort. Worktrees (4.x) keep `.factory/jobs` outside the folder agents work in.

## Tests

Every transition and every refusal through the public API; the contract suite on both stores in temporary folders; the CLI through its exported `main(argv, io)`.
