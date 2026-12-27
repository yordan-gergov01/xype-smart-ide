# Spec: browser verifier (slice 7.1)

Implements brief §3.10 with ADR-0052. Builds on the orchestrator (spec `orchestrator`), the process group and the job folder.

## Config

`.factory/config.json` may have a `verify` block, read from the job's base commit:

```json
"verify": {
  "address": "https://test.example.com",
  "model": "claude-sonnet-5-6",
  "max_turns": 30,
  "max_budget_usd": 1.5
}
```

`address` is an origin: `https`, or `http` for `localhost`, `127.x.x.x` and `[::1]`; no user, path, query or fragment. All four fields are required. Without the block the stage is skipped.

## Transitions

| From | Event | Actor | To |
|---|---|---|---|
| merge / waiting-human | `merge.done` | human | verify / active |
| verify / active | `verify.passed` | spine | verify / done |
| verify / active | `verify.failed` | spine | verify / needs-human |
| verify / active | `verify.skipped` | spine | verify / done |
| verify / active or needs-human | `verify.waived` | human | verify / done |

`resume` and `stage.failed` work as in every stage. `cancel` is refused at `verify`.

## Commands

- `mark-merged <id>` records the merge. Without an address it also sends `verify.skipped`, says why, and removes the worktree; `run` finishes a job that was cut off in between, without a Claude sign-in.
- `run <id>` at `verify` shows the model, the caps and the address, and asks the person to agree only once the change is deployed there.
- `finish-unverified <id>` shows `verify.md`, asks, and closes the job.

## The stage

1. The worktree is still at the gate's commit, and the spec is the approved text.
2. The browser opens `/`. When the address does not answer (a gateway's 502, 503 or 504 counts as that), or no browser works, the run ends with an error and the job stays at `verify / active`; nothing was paid for. A `/` that leads to another address does not stop the stage, since other pages may be public.
3. Checks from an earlier run (`verify-checks.json`) are run first. When the job has not failed to verify since they were written, or they prove every criterion, that is the result.
4. Otherwise the `verifier` agent gets `spec.md`, `changes.diff`, `changed-files.txt` and `build.md`, and after a failure also `previous-checks.json` and `last-result.md`. A refused document is asked for once more.
5. Each check runs in its own process and browser: 10 s per step, 60 s per check, at most 40 checks of 30 steps. A page that does not load while the address answers is a failed check.
6. `verify.md` gets the result of every criterion with its checks step by step. The terminal gets the criterion, the step's number and the problem only.
7. The job is done when every criterion has a check and all its checks passed; otherwise it needs a person.

Refused in `checks.json`: unknown fields or steps, a criterion left out, invented, or both checked and unchecked, a path that could name another address, a check that does not begin with `open` and end with an expectation, one an empty page would pass after its last page load, text of more than one line, and text shaped like a known sign-in value, which is refused before it is written to the job folder.

## Seam

`BrowserChecker.run({ origin, steps, timeoutMs }, signal)` returns `{ outcome, step, problem, blocked, durationMs }`. `outcome` is `passed` only for exit code 0 in time, `not-checked` when nothing can be said about the page. Problems: `not-found`, `many`, `mismatch`, `away`, `password`, `timeout`, `unreachable`, `browser`. `PlaywrightChecker` is the adapter, `FakeBrowserChecker` the fake; both pass `testing/browser-checker-contract.ts`.

The program (`src/browser/`) gets the gate's allowlist of environment variables, a temporary folder of its own, which also holds the browser's profile and is removed after every check, and a file with the steps. The integrity check watches its folder.

## Limits

- Pages behind a sign-in are checked only with a test account (spec `preview-check`).
- Known sign-in shapes are refused; an unknown one that the agent writes into a step would stand in the job folder.
- The checks act on a real deployment; use a test environment.
- `playwright-core` itself is not watched by the integrity check, like the rest of `node_modules`.

## Acceptance

1. With the fake runner and a page on this machine, a job goes from the issue to `verify / done` through a real browser.
2. A page cannot reach a second address in any tried way.
3. A failed or missing check never ends as passed, and the agent does not rewrite failed checks before a person resumed.
4. Without an address the job ends as skipped, visibly, without a sign-in.
5. An address that does not answer costs nothing and leaves the job active.
