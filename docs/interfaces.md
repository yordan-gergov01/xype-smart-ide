# Core interfaces

Every external dependency sits behind one of these. Each has a real adapter, an in-memory fake and a shared contract suite (brief §7.2). Callers import only the interface; adapters are wired in the composition roots (rule 03). Layout: ADR-0006.

Conventions:

- Async everywhere on I/O. Pure computation stays sync.
- Python domain values are frozen `dataclass(slots=True)`; TypeScript values are `readonly`.
- Errors are typed per module, all subclasses of the module's base error (`XypeError` in Python).

## Where each interface lives

| Area           | Interface(s)                                                                                                            | Location                                                                                                                                                                                                                                                                                             | Status                                |
| -------------- | ----------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- |
| Shared         | `XypeError`, `DependencyUnavailableError`, `Clock` (+ `SystemClock`), `SecretBytes`                                     | `server/common_lib/errors.py`, `clock.py`, `secret_bytes.py`; `FakeClock` in `tests/support`                                                                                                                                                                                                         | implemented                           |
| auth           | `CredentialVerifier`, `UserStore`, `RefreshTokenStore`, `RateLimiter`; values `Principal`, `Credential`, `AccessClaims` | `backend/services/auth/` (seams), `backend/dal/auth/` (adapters), `common_lib/auth.py` (values and errors)                                                                                                                                                                                           | implemented                           |
| health         | `DependencyProbe`                                                                                                       | `backend/services/health/`; adapters in `backend/dal/health/`                                                                                                                                                                                                                                        | implemented                           |
| runs           | `RunStore`, `RunQueries`, `FactoryMetrics`; `RunService` and `JobFeed` on top                                           | `backend/services/runs/` (seams), `backend/dal/runs/` and `backend/core/metrics.py` (adapters), `common_lib/factory.py` and `common_lib/runs.py` (values); fake and contract suite in `tests/support`                                                                                                | implemented                           |
| runner         | `ClaudeRunner`                                                                                                          | `packages/factory-spine/src/runner.ts` (ADR-0041); `ClaudeProcessRunner` adapter, `FakeRunner`, `fake-claude.mjs` and the contract suite in `src/testing/`                                                                                                                                           | implemented                           |
| jobs           | `JobStore`, `Clock`; `Spine` on top                                                                                     | `packages/factory-spine/src/` (ADR-0042); `FsJobStore` adapter, `MemoryJobStore` and `FakeClock` in `src/testing/`                                                                                                                                                                                   | implemented                           |
| dashboard      | `Hub`, `Host`                                                                                                           | `clients/webview-ui/src/hub/hub.ts`, `clients/webview-ui/src/host/host.ts` (ADR-0051); `HttpHub` adapter, `MemoryHub`, a loopback hub and the contract suite in `src/hub/testing/`; for the IDE `MessageHub`, `HubRelay` and `RememberingHub` with the seams `Port` and `CredentialStore` (ADR-0054) | implemented                           |
| gate           | `Gate`                                                                                                                  | `packages/factory-spine`                                                                                                                                                                                                                                                                             | planned (3.6)                         |
| risk           | `RiskRules`                                                                                                             | `packages/factory-spine` (ADR-0044)                                                                                                                                                                                                                                                                  | planned (3.6)                         |
| issues         | `IssueSource`; `admitIssue`, `issueFile`                                                                                | `packages/factory-spine/src/issues.ts` (ADR-0042); `GhIssueSource` adapter, `MemoryIssueSource`, `fake-gh.mjs` and the contract suite in `src/testing/`                                                                                                                                              | implemented (GitHub; Jira in Phase 6) |
| code host      | `CodeHost`                                                                                                              | `packages/factory-spine/src/code-host.ts` (ADR-0042); `GhCodeHost` adapter, `MemoryCodeHost`, `fake-gh.mjs` and the contract suite in `src/testing/`                                                                                                                                                 | implemented (GitHub)                  |
| browser checks | `BrowserChecker`, `BrowserExplorer`                                                                                     | `packages/factory-spine/src/browser-checker.ts` (ADR-0052); `PlaywrightChecker` adapter, `FakeBrowserChecker` and the contract suite in `src/testing/`                                                                                                                                               | implemented                           |
| test account   | `TestAccountStore`                                                                                                      | `packages/factory-spine/src/test-account.ts` (ADR-0056); `WindowsAccountStore` adapter, `MemoryAccountStore` and the contract suite in `src/testing/`                                                                                                                                                | implemented (Windows)                 |
| proposals      | `ProposalHost`                                                                                                          | `packages/factory-spine/src/proposal-host.ts` (ADR-0052, ADR-0057); `GhProposalHost` adapter, `MemoryProposalHost`, `fake-gh.mjs` and the contract suite in `src/testing/`                                                                                                                           | implemented (GitHub)                  |
| events         | `EventSink` (the hub), `JobObserver`                                                                                    | `packages/factory-spine/src/` (ADR-0053); `HubEventSink` adapter, `MemoryEventSink`, `FakeHub` and the contract suite in `src/testing/`                                                                                                                                                              | implemented                           |

Planned interfaces are sketches; each is fixed in the slice that gives it a real adapter, with its fake and contract suite.

## auth (ADR-0014)

Values and errors live in `common_lib/auth.py`, so the adapters in `backend/dal/auth` can return them without importing the service layer.

```python
@dataclass(frozen=True, slots=True)
class Principal:
    user_id: UUID
    team_id: UUID
    role: Literal["developer", "admin"]

@dataclass(frozen=True, slots=True)
class Credential:
    kind: Literal["client_credentials"]   # "oidc_id_token" later
    client_id: str
    secret: SecretBytes

class CredentialVerifier(Protocol):
    """Client credentials now, OIDC ID tokens later. Raises InvalidCredentialsError.
    Returns the principal and the stored state it was verified against."""
    async def verify(self, credential: Credential) -> VerifiedCredential: ...

class UserStore(Protocol):            # Postgres `users`, `teams`
    async def find_credentials(self, client_id: str) -> StoredCredentials | None: ...
    async def record_login(self, user_id: UUID, at: datetime) -> None: ...
    async def create_team(self, name: str) -> UUID: ...             # ConflictError
    async def find_team(self, name: str) -> UUID | None: ...
    async def create_user(self, *, team_id, email, display_name, role, client_id, secret_hash) -> UUID: ...
    async def set_active(self, client_id: str, *, active: bool) -> UUID | None: ...
    async def set_secret_hash(self, client_id: str, secret_hash: str) -> UUID | None: ...

class RefreshTokenStore(Protocol):    # Postgres `refresh_tokens`, by peppered hash
    async def add(self, token: NewRefreshToken, *, secret_hash: str) -> bool:
        """Only while the user is active and still has `secret_hash` (per-user lock)."""
    async def rotate(self, token_hashes: Sequence[str], new_token_hash: str, *,
                     now: datetime, refresh_ttl_seconds: int) -> Rotated | Reused | NotFound:
        """Atomic; reuse of a revoked token revokes its family."""
    async def revoke_user(self, user_id: UUID, *, now: datetime) -> None: ...

class RateLimiter(Protocol):          # Redis, GCRA in one Lua script; fails closed
    async def acquire(self, key: str, *, limit: int, period_seconds: int,
                      now: datetime, cost: int = 1) -> RateDecision: ...
```

`AuthService` (`login`, `refresh`, `authenticate`) and `ClientAdmin` (`create_team`, `create_client`, `disable_client`, `rotate_secret`) are built from these in `backend/core/auth.py`, shared by the composition roots `backend.main` and `backend.admin_cli`.

## health

```python
class DependencyProbe(Protocol):
    """One dependency's reachability check. Raises DependencyUnavailableError when the
    dependency cannot be reached; any other exception is a bug in the probe."""
    name: str
    async def check(self) -> None: ...
```

## event API (ADR-0047, slice 5.1)

What a spine sends and the dashboard reads. Everything needs `Authorization: Bearer <access token>` (ADR-0014) and stays within the token's team.

### `POST /api/v1/events`

```ts
interface EventsRequest {
  events: FactoryEventBody[];
} // 1 to 100, all or nothing, body <= 128 KiB
interface EventsResponse {
  accepted: number;
  ignored: number;
} // ignored: already stored

interface Common {
  event_id: string; // UUID, the same on every retry of this event
  job: {
    repository: string; // GitHub owner/name in LOWERCASE
    issue: number;
    created_at: string; // job.json createdAt; part of the job's identity
  };
  at: string; // ISO 8601 with an offset (Date.toISOString())
}

type FactoryEventBody = Common &
  (
    | { type: 'job.created' } // at = createdAt; shows the job during intake
    | {
        type: 'job.transition';
        seq: number; // 1 for the first history entry, 2 for the second, ...
        name: EventType; // the spine's: 'intake.accepted', 'spec.written', ...
        // 'merge.done' enters verify; a job ends there (ADR-0052)
        actor: Actor;
        left: { stage: Stage; status: Status; since: string }; // the job before: since = its updatedAt
        entered: { stage: Stage; status: Status }; // the job after
        review_round: number; // after the transition
        band?: RiskBand; // required on gate.passed and risk.assessed, else absent
        pr?: number;
      } // optional on pr.opened, else absent
    | {
        type: 'agent.finished'; // one runs.jsonl line, without its session id
        stage: Stage;
        agent: AgentName;
        model: string; // claude-..., fable, opus, sonnet or haiku; send others as 'other'
        outcome:
          | 'success'
          | 'error_max_turns'
          | 'error_max_budget_usd'
          | 'error_during_execution'
          | 'no_progress'
          | 'time_limit'
          | 'broke_off' // no result: the spine's own count, cost at most
          | 'other';
        is_error: boolean;
        turns: number;
        duration_ms: number; // whole numbers: round duration_ms
        estimated_cost_usd: number;
        // Absent from a spine before 2026-12-30, or when it could not be told; never 0 for that.
        tools?: { read; grep; glob; edit; write; command: number }; // calls, all six
        busy?: { rate_limit; overloaded; server_error; other: number }; // requests made again
        instructions?: string; // 12 hex digits: a digest of the agent's instructions
        claude_version?: string; // '2.1.353'
        tokens?: { input; output; cache_read; cache_write: number }; // of all models
        box?: Box;
      } // only agents that change files have one
    | {
        type: 'checks.finished'; // one run of the project's checks
        stage: Stage;
        outcome: 'passed' | 'failed' | 'timed_out' | 'stopped';
        duration_ms: number;
        box?: Box;
      }
    | {
        type: 'trouble.recorded'; // something outside the agents' work failed
        stage: Stage;
        trouble: 'docker' | 'git' | 'code-host' | 'browser' | 'claude' | 'lock';
      } // lock: recovered
    | {
        type: 'verdict.recorded'; // one lens of one review round
        lens: ReviewLens;
        review_round: number;
        verdict: 'pass' | 'changes';
      }
    | {
        type: 'findings.settled'; // one lens of one round, after the refuter; absent when it failed
        lens: ReviewLens;
        review_round: number;
        blockers: number;
        majors: number;
        minors: number;
        refuted: number; // of the blockers and majors
      }
    | {
        type: 'answer.checked'; // the form of an agent's document was checked
        stage: Stage;
        agent: AgentName;
        accepted: boolean;
      }
  );
```

```ts
interface Box {
  install_ms: number;
  installed: boolean; // false: the project's install.sh failed
  peak_mb?: number;
  cpu_ms?: number;
  out_of_memory?: boolean; // all three or none
}
```

An unknown field, an unknown word, a wrong type or a time more than 10 minutes ahead refuses the whole batch. Events may arrive late, repeated and in any order. Any of them creates the project and the job.

| Answer                                      | Meaning for the sender                                                                       |
| ------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 200                                         | Stored; drop the batch                                                                       |
| 401 `invalid_token`                         | Refresh the token, send again                                                                |
| 429 `rate_limited`, 503 `unavailable`       | Keep the batch, send again later (429: after `Retry-After`)                                  |
| 413 `body_too_large`, 422 `invalid_request` | Never retry as is: send the events one by one and set the refused one aside, for a newer hub |

How the spine sends them: "events" below. A new word in the spine (an event, stage, agent, lens, tool or trouble) must reach the hub first: `common_lib/factory.py` and the CHECKs.

### Reads

| Route                                           | Answer                                                                                                                                                                            |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/v1/board?per_stage=`                  | Open jobs by stage (`columns[].total`, the newest `per_stage` jobs), and `position` to follow the stream from                                                                     |
| `GET /api/v1/jobs?stage=&status=&after=&limit=` | Jobs, newest first; `next` is the next `after`, or null                                                                                                                           |
| `GET /api/v1/jobs/{id}`                         | One job                                                                                                                                                                           |
| `GET /api/v1/jobs/{id}/history?after=&limit=`   | Its events by their own time, oldest first, whatever order they arrived in; paged the same way                                                                                    |
| `GET /api/v1/spending?from=&to=`                | Estimated cost and runs: `total`, `by_model` (the 20 costliest, the rest as `other`), `by_stage`, `by_day`                                                                        |
| `GET /api/v1/cycle-time?from=&to=`              | Median and 90th percentile of the jobs merged in the window, up to the merge (`verify` is not counted): `total`, `waiting` (for a person), and working and waiting time per stage |
| `GET /api/v1/evaluation?from=&to=` | How the jobs that ended in the window went, below |

Page sizes go up to 100. Windows are whole UTC days, both included, at most 366; the last 30 days by default. A missing job and another team's job both answer 404 `not_found`.

### `GET /api/v1/evaluation`

Over the jobs merged or rejected in the window, each with all that happened to it, before and after. A share is `{ hits, of }`; with `of` 0 there was nothing to count. There is no total score.

| Field | `hits`, or the number | `of` |
| --- | --- | --- |
| `jobs.merged`, `jobs.rejected` | Jobs merged; refused by intake or cancelled | |
| `jobs.first_time.spec`, `.checks`, `.review` | Jobs whose first transition out of that stage was `spec.approved`, `gate.passed`, `review.passed` | Jobs that left the stage; a stage that stopped for another reason counts here too |
| `jobs.untouched` | Merged without `resume`, `spec.changes-requested`, `limit.raised` or `checks.again` | Merged jobs |
| `jobs.stopped` | Jobs that were `needs-human` at least once | Jobs |
| `jobs.rebuilt`, `jobs.extra_builds` | Jobs with more than one `build.done`; the builds after the first | Jobs with a build |
| `jobs.escaped` | Merged jobs with a `verify.failed`: not every check an agent wrote for the deployed change passed | Merged jobs whose deployed change was checked |
| `merged_work` | Medians over the merged jobs of the turns, the time and the estimated cost of all their runs; null without runs | |
| `rejected_cost_usd` | Estimated cost of the rejected jobs; null when none has a recorded run | |
| `checks` | `checks.finished` by outcome; none from a spine before 2026-12-30 | |
| `agents[]` | By agent: `runs`; `failed` (`is_error`); `used_up` (turns or money); medians; cost | |
| `agents[].no_progress` | Runs stopped for repeating a call | Runs whose spine counts tool calls: older ones did not tell |
| `agents[].accepted` | Documents of the right form | Documents checked |
| `lenses[].changes` | Reviews with the verdict `changes`, before the refuter | Reviews |
| `lenses[].findings` | Sums of `findings.settled`; null when none was reported; `reviews` says for how many it was. `refuted` is another agent's judgement | |

### `GET /api/v1/stream?job_id=`

Server-sent events, for the team or for one job:

```text
event: ready          first message; its id is where the stream starts
event: job            data: { type, at, job }   job as in GET /jobs/{id}, as it stands now
: ping                every 15 s without events
```

- Load the board, then open the stream with the header `Last-Event-ID: <position>`; without the header it starts now.
- Read it with `fetch`: `EventSource` cannot send the token, and the token never goes in the URL.
- The stream ends when the access token expires (at most 15 minutes) or the store fails. Refresh the token and reconnect with the last `id`. At most 10 streams per user and hub process.

### Seams

```python
class RunStore(Protocol):
    async def append(self, reporter: Principal, events: Sequence[FactoryEvent]) -> Appended: ...

class RunQueries(Protocol):              # position, board, jobs, job, history, feed, spending, cycle_time
    async def feed(self, team_id: UUID, *, after: int, job_id: UUID | None, limit: int) -> Sequence[FeedEntry]: ...

class FactoryMetrics(Protocol):          # fixed labels only (rule 08)
    def accepted(self, event: FactoryEvent) -> None: ...
    def ignored(self, count: int) -> None: ...
    def streams(self, open_streams: int) -> None: ...
```

## overlay and config (ADR-0043)

```ts
// factory-pack
function overlayFiles(): readonly { name: string; content: string; executable: boolean }[];
function defaultConfig(): OverlayConfig; // pack, parallel_jobs, review_rounds, stages
const PACK_VERSION: string;

// factory-spine
function initProject(root: string, files: readonly OverlayFile[]): Promise<string[]>;
// OverlayExistsError, UnsafePathError; writes nothing when it refuses
function parseFactoryConfig(text: string): FactoryConfig; // ConfigInvalidError
```

`xype-factory init [--root <dir>]` writes `.factory/config.json`, `checks.sh` (from the project's manifests, or a template that fails until filled in), `install.sh`, `box.Dockerfile` and `box.json` for the closed box, and `README.md`, and adds `.factory/jobs/` to `.gitignore` when missing. Spec: `.claude/specs/factory-pack/init.md`. `xype-factory setup` does the same with a person, reports what a first job still needs and tries the checks: `.claude/specs/project-setup/spec.md`.

## gate and risk (ADR-0044)

```ts
interface GateRun {
  checksFile: string;
  order: BoxOrder;
  timeoutMs: number;
  band: RiskBand;
  report(line: string): void;
  onBox?(facts: BoxFacts): void;
}
interface GateResult {
  passed: boolean;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  log: string;
}
interface GateRunner {
  run(gate: GateRun, signal: AbortSignal): Promise<GateResult>;
}
function parseRiskRules(text: string): readonly RiskRule[]; // RiskRulesInvalidError
function ruleBand(
  paths: readonly string[],
  rules: readonly RiskRule[],
): { band: RiskBand; reasons: readonly string[] };
```

`BoxGate(boxes)` is the adapter: it runs the script in a new box that holds only the commit. `FakeGate` is the fake; both pass `src/testing/gate-contract.ts`. `log` stays local. `gate.passed` carries `band`; `job.ruleBand` keeps the highest, and `risk.assessed` below it is refused. Spec: `.claude/specs/factory-spine/gate-risk.md`.

## the closed box (ADR-0058)

```ts
interface Boxes {
  ready(signal: AbortSignal): Promise<void>; // BoxError says what is missing
  open(order: BoxOrder, report: (line: string) => void, signal: AbortSignal): Promise<Box>;
  sweep(label: string): Promise<void>; // boxes an earlier run left
}
```

`DockerBoxes` is the adapter, `FakeBoxes` the fake. Spec: `.claude/specs/isolation/spec.md`.

## jobs (ADR-0042)

```ts
interface JobStore {
  create(job: Job): Promise<void>; // JobExistsError
  get(id: string): Promise<Job>; // JobNotFoundError, JobFileInvalidError
  list(): Promise<readonly Job[]>; // oldest first
  update(id: string, change: (job: Job) => Job): Promise<Job>; // one locked step; JobLockedError
}
```

Every method refuses an id other than `issue-<n>` (`InvalidJobIdError`) before it touches storage. `Spine.send(id, event)` is `update` with the transition table (`applyEvent`).

## issues (ADR-0042, slice 4.1)

```ts
interface IssueRecord {
  // as the source reports it
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly url: string;
  readonly open: boolean;
  readonly labels: readonly string[];
  readonly author: string; // login of the person who opened it
}

interface Issue {
  // admitted
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly url: string;
}

interface IssueSource {
  labelled(label: string, signal: AbortSignal): Promise<readonly number[]>; // open, at most 100
  hasLabel(label: string, signal: AbortSignal): Promise<boolean>;
  addLabel(label: string, about: string, signal: AbortSignal): Promise<void>; // only `setup`, after a yes
  get(issue: number, signal: AbortSignal): Promise<IssueRecord>; // IssueSourceError if missing
  canWrite(login: string, signal: AbortSignal): Promise<boolean>; // write, maintain or admin
}

function admitIssue(source: IssueSource, issue: number, signal: AbortSignal): Promise<Issue>;
function issueFile(issue: Issue, nonce?: string): string; // issue.md with the issue block
```

`admitIssue` refuses (`IssueRefusedError`) an issue that is closed, lacks the `factory` label, exceeds GitHub's sizes, has no https link, or was opened by someone without write access. `GhIssueSource({ executable, repo, env })` runs `gh` by absolute path without a shell, in an empty temporary folder, always naming the host (`--repo github.com/owner/name`, `api --hostname github.com`; the repository from the project's `origin` on github.com), without `GH_HOST` and `GH_REPO`, and refuses an answer whose link is not an issue of that repository; errors name the command only. Both adapters pass `src/testing/issue-source-contract.ts`.

## events (ADR-0053, slice 5.2)

```ts
interface JobObserver {
  // told after the change is on disk; never throws, never waits for a network
  created(job: Job): Promise<void>;
  moved(before: Job, event: FactoryEvent, after: Job): Promise<void>;
  agentRan(job: Job, run: AgentRun): Promise<void>; // also a run without a result
  checksRan(job: Job, run: ChecksRun): Promise<void>;
  troubled(job: Job, trouble: Trouble, at: Date): Promise<void>; // ADR-0064
  reviewed(job: Job, lens: ReviewLens, verdict: 'PASS' | 'CHANGES', at: Date): Promise<void>;
}

interface EventSink {
  // never throws for what the other side does
  send(events: readonly HubEvent[], signal: AbortSignal): Promise<SinkResult>; // 1 to 100, all or nothing
  check(signal: AbortSignal): Promise<SinkTrouble | undefined>;
}
type SinkResult =
  | { outcome: 'stored' }
  | { outcome: 'refused' } // the same batch would be refused again
  | { outcome: 'later'; trouble: SinkTrouble; afterMs?: number };
type SinkTrouble = 'unreachable' | 'busy' | 'sign-in';
```

`new Spine(store, clock, observer?)`; the orchestrator uses the spine's observer. `HubReporter` is the observer that turns changes into events; `HubSender` saves them in the `EventOutbox` and sends them in the background; `FactoryWiring.hub` holds the sink, undefined when no hub is set up. Use: `docs/runbooks/hub-events.md`.

## runner (ADR-0041)

```ts
interface StageRun {
  readonly prompt: string; // written by the spine; untrusted text stays in files
  readonly systemPromptFile?: string; // --append-system-prompt-file
  readonly model: string;
  readonly permissionMode: 'default' | 'acceptEdits' | 'plan' | 'dontAsk';
  readonly allowedTools: readonly string[];
  readonly disallowedTools: readonly string[];
  readonly maxTurns: number;
  readonly maxBudgetUsd: number;
  readonly cwd: string;
}

interface StageResult {
  // metadata only
  readonly sessionId: string;
  readonly claudeCodeVersion: string | null;
  readonly subtype: string; // success, error_max_turns, error_max_budget_usd, ...
  readonly isError: boolean;
  readonly numTurns: number;
  readonly durationMs: number;
  readonly estimatedCostUsd: number; // total_cost_usd, an estimate
  readonly tokens?: Tokens; // modelUsage, all models together; absent when not told
}

interface ClaudeRunner {
  run(stage: StageRun, signal: AbortSignal, onTool?: OnTool, onBusy?: OnBusy): Promise<StageResult>;
}
```

`ClaudeProcessRunner({ executable: { file, args }, env })` spawns `claude -p --output-format stream-json --verbose` without a shell, always with the pack's stage guard (below); an error stop (max turns, budget) is a result with `isError`, a session without a result is `RunnerError`, an abort is `RunnerAbortedError`, and a refused argument or an API-key session is `RunnerRefusedError`. `FakeRunner` replays a recording in-process; both pass `src/testing/runner-contract.ts`.

## stage guard (ADR-0041, ADR-0043)

```ts
// factory-pack
interface StageGuard {
  readonly settings: string; // inline JSON for --settings
  readonly deny: readonly string[]; // FIXED_DENY, appended to --disallowedTools
}
interface StageGuardOptions {
  readonly worktree: string; // absolute; the hook confines file tools to it
  readonly node?: string; // absolute; defaults to process.execPath
}
function stageGuard(options: StageGuardOptions): StageGuard; // PackError when a path is relative or the hook fails its self-test
```

Every stage run gets `--restricted --settings <json> --strict-mcp-config` and the fixed deny rules. The hook (`src/hooks/stage-guard.mjs`) reads the PreToolUse JSON on stdin and exits 0 (allow) or 2 (deny, a short reason on stderr that never repeats the call); anything it cannot read is denied. Whether Claude Code loads `--settings` and its hooks this way is pending the owner's check (`docs/runbooks/stage-guard-check.md`). Spec: `.claude/specs/factory-pack/spec.md`.
