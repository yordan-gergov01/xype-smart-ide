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
| inbound, issues | `InboundSource`, `InboundEvent`, `InboundReport`, `IssueSource`; `admitIssue`, `issueFile` | `packages/factory-spine/src/inbound.ts`, `issues.ts` (ADR-0042, ADR-0065); `GhIssueSource` adapter, `MemoryIssueSource`, `fake-gh.mjs` and the contract suites in `src/testing/` | implemented (GitHub; Jira in slices 3.2 and 3.3) |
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
    issue: number | string; // a GitHub number, or a Jira key like ABC-12; its `issue_url` is null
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
        trouble: 'docker' | 'git' | 'code-host' | 'browser' | 'claude' | 'lock' | 'tracker';
      } // lock: recovered; tracker: Jira gave no answer, or was busy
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
| `GET /api/v1/evaluation?from=&to=&…` | How the jobs that ended in the window went, below |
| `GET /api/v1/system?from=&to=&repository=` | How the machinery around the agents did, below |
| `GET /api/v1/tickets/changes?key=&key=` | The newest change of each of 1 to 50 tickets that a webhook told of, below |

Page sizes go up to 100. Windows are whole UTC days, both included, at most 366; the last 30 days by default. A report that takes longer than 12 seconds, its wait for a free place included, answers 503. A missing job and another team's job both answer 404 `not_found`.

### `GET /api/v1/evaluation`

Over the jobs merged or rejected in the window, each with all that happened to it, before and after. The source of every number is the events above.

Filters: `repository`, `ending` (`merged`, `rejected`), `agent`, `model`, `stage`. The last three ask for jobs with one run that fits all of them, and narrow `agents` and `versions` to such runs; every other number is about those jobs as a whole.

| Field | Meaning |
| --- | --- |
| `first`, `last` | The window |
| `jobs`, `before` | Results of the jobs that ended in the window, and in as many days right before it |
| `weeks`, `monday` | The same by the UTC week in which the jobs ended; a week at the edge of the window is not whole, a week without jobs is absent |
| `merged`, `rejected` | Jobs merged; refused by intake or cancelled |
| `shares`, `hits`, `of` | Per measure below: jobs that show it, of the jobs where it is known. With `of` 0 nothing is known. There is no total score |
| `extra_builds` | `build.done` after the first of a job, in all |
| `merged_work`, `agent_seconds`, `turns`, `estimated_cost_usd` | Medians over the merged jobs of the sums over their runs; `jobs` says how many have a recorded run; null without any |
| `rejected_cost_usd` | Estimated cost of the rejected jobs; null when none has a recorded run |
| `checks`, `passed`, `failed`, `timed_out`, `stopped` | `checks.finished` by outcome; none from a spine before 2026-12-30 |
| `agents`, `agent`, `runs`, `used_up`, `median_turns`, `median_seconds` | By agent. `failed`: runs with `is_error`; `used_up`: ended by their turns or money |
| `no_progress` | Runs stopped for repeating a call, of the runs whose spine counts tool calls |
| `accepted` | Documents of the right form, of those checked; not known with a filter by model |
| `use`, `counted`, `tools`, `busy` | Sums over the `counted` runs that told: calls by tool, and requests made again by reason |
| `read`, `grep`, `glob`, `edit`, `write`, `command` | Calls by tool, as in `agent.finished` |
| `rate_limit`, `overloaded`, `server_error`, `other` | Requests Claude Code made again, by reason |
| `tokens`, `tokens_told`, `input`, `output`, `cache_read`, `cache_write` | Sums over the `tokens_told` runs that told |
| `boxes_told`, `peak_mb`, `cpu_seconds` | The most memory of one box and the processor time of all, over the runs whose kernel told |
| `versions`, `model`, `instructions`, `median_cost_usd` | Runs by agent, model and digest of the instructions, from the `first` to the `last` day they were used; the newest 100 |
| `lenses`, `lens`, `changes` | Reviews with the verdict `changes`, before the refuter, of all |
| `findings`, `reviews`, `blockers`, `majors`, `minors`, `refuted` | Sums of `findings.settled` over `reviews` reviews; null when none was reported. `refuted` is another agent's judgement |
| `choices`, `repositories`, `models` | What the jobs of the window can be filtered by, whatever the filter is now |

| Measure | A job shows it when | Known for |
| --- | --- | --- |
| `spec_first`, `checks_first`, `review_first` | Its first transition out of that stage was `spec.approved`, `gate.passed`, `review.passed` | Jobs that left the stage, also because something else failed there |
| `rebuilt` | It has more than one `build.done` | Jobs with one |
| `stopped` | It was `needs-human` at least once | All |
| `untouched` | It has no `resume`, `spec.changes-requested`, `limit.raised` or `checks.again` | Merged jobs |
| `escaped` | It has a `verify.failed`: not every check an agent wrote for the deployed change passed | Merged jobs whose deployed change was checked |
| `run_failed` | A run ended with `is_error` | Jobs with a recorded run |
| `no_progress` | A run was stopped for repeating a call | Jobs with a run whose spine counts tool calls |
| `used_up` | A run used up its turns or its money | Jobs with a recorded run |
| `answer_refused` | A document of an agent had the wrong form | Jobs with a checked document |
| `needs_info` | It has an `intake.needs-info` | All |
| `spec_returned` | A person sent the spec back, at any time | Jobs whose spec waited for a person |
| `tests_disputed` | The builder refused the tests it was given | Jobs whose builder answered |
| `tests_weak` | A review sent the tests back | Jobs that left the review |
| `trouble` | It has a `trouble.recorded` | Jobs with one, or with a run whose spine would tell |
| `install_failed` | `install.sh` failed in a box | Jobs with a box |
| `out_of_memory` | A box ran out of memory | Jobs with a box whose kernel told |
| `job_limit` | It has a `limit.reached` | All |
| `checks_failed` | A run of the checks failed or ran out of time | Jobs with a recorded run of the checks |
| `findings_refuted` | The refuter rejected a blocker or major | Jobs with settled findings |

`GET /api/v1/evaluation/jobs` takes the same window and filters and answers a page of jobs as `GET /api/v1/jobs` does. With `measure` and `hit` (`true` or `false`), only the jobs that show the measure, or those known not to: as many as `hits`, or `of` less `hits`.

### `GET /api/v1/system`

What happened in the window, in every job, also in those still open: other jobs than the evaluation's. Filter: `repository`.

| Field | Meaning |
| --- | --- |
| `first`, `last` | The window |
| `stages`, `stage`, `active`, `waiting`, `median_seconds`, `p90_seconds` | Per stage, over the jobs that left a state of it in the window: seconds as `active`, also while nothing ran, and seconds waiting for a person. A state nobody has left yet is not in it |
| `queue`, `status`, `oldest` | Open jobs as they stand now, whatever the window, and since when the oldest stands there |
| `signs`, `times`, `jobs`, `of` | Per sign below: how many times, in how many jobs, and of how many runs or boxes that could tell; `of` is null where only the bad ones are recorded |
| `repeated`, `rate_limit`, `overloaded`, `server_error`, `other` | Requests Claude Code made again, by reason; null when no run told |
| `median_install_seconds` | Of `install.sh` in the boxes |
| `repositories` | The team's projects |

The signs overlap: a run that is out of time can also be what ended its job's limits. Never add them up.

| Sign | Source |
| --- | --- |
| `docker`, `git`, `code-host`, `browser`, `claude`, `lock`, `tracker` | `trouble.recorded`. `docker` and `git` can also come from the project or from what an agent left |
| `install_failed`, `out_of_memory` | `box` of a run or of the checks |
| `job_limit` | `limit.reached` |
| `max_turns`, `max_budget`, `time_limit` | `outcome` of an agent run; `time_limit` only from a spine since 2026-12-30 |
| `rate_limit`, `overloaded`, `server_error`, `other_refusal` | Agent runs with at least one request made again for that reason |

`GET /api/v1/system/jobs?sign=` takes the same window and filter and answers a page of the jobs that showed the sign: as many as its `jobs`.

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

### Webhooks (ADR-0068)

`POST /api/v1/webhooks/jira/{webhook_id}` takes what Jira Cloud sends, without an access token. Headers: `X-Hub-Signature: sha256=<hex>`, the HMAC of the body with the webhook's secret, and `X-Atlassian-Webhook-Identifier`.

| Answer | Meaning |
| --- | --- |
| 200 `{"stored": true}` | New, and about a ticket |
| 200 `{"stored": false}` | Known already, or about no ticket |
| 401 `webhook_refused` | Wrong signature, or no such webhook: the same answer, before anything is read. Also a disabled one that tells of a ticket |
| 413, 422 | Too long, no id, or not the documented form; Jira does not send it again |
| 429, 503 | Jira sends it again |

`GET /api/v1/tickets/changes` answers `{"changes": [{"key": "ABC-12", "kind": "changed" | "closed" | "deleted", "number": 42}]}` for the caller's team. Another number than last time means that the ticket changed since. A ticket that is missing says nothing: a webhook can get lost, and what is older than 30 days is deleted.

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

class WebhookStore(Protocol):            # create, disable, add, latest (ADR-0068)
    async def add(self, webhook_id: UUID, change: TicketChange, *, delivery_hash: str, at: datetime, keep_after: datetime) -> bool | None: ...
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

Every method refuses an id other than `issue-<n>` and `jira-<key>` (`InvalidJobIdError`) before it touches storage. `Spine.send(id, event)` is `update` with the transition table (`applyEvent`).

## issues and inbound events (ADR-0042, ADR-0065)

```ts
interface InboundEvent {
  // points only: safe for the metadata-only hub
  readonly source: string; // github
  readonly ref: string; // 74, ABC-12
}

interface InboundReport {
  // as the source reports it, before anything is decided
  readonly ref: string;
  readonly title: string;
  readonly body: string;
  readonly url: string;
  readonly open: boolean;
  readonly labels: readonly string[];
  readonly author: string; // the account that wrote it
  readonly type?: string;
  readonly priority?: string;
  readonly duplicateOf?: string; // the ref of the original
  readonly remarks?: readonly Remark[]; // comments of people: day and text, no name; the newest that fit
  readonly remarksLeft?: number;
  readonly attachments?: readonly string[]; // names only
}

interface InboundSource {
  // every source; InboundSourceError when it cannot answer
  readonly name: string;
  waiting(signal: AbortSignal): Promise<readonly InboundEvent[]>; // GitHub: open, labelled, at most 100
  read(ref: string, signal: AbortSignal): Promise<InboundReport>;
  mayStart(author: string, signal: AbortSignal): Promise<boolean>; // and all who can edit; GitHub: write, maintain or admin
}

interface ReportSource {
  // what nobody let into the factory; the triage reads it (ADR-0069)
  readonly name: string;
  unsorted(signal: AbortSignal): Promise<UnsortedReports>; // `reports`: ref and when it changed last, at most 100; `complete`: whether these are all
  read(ref: string, signal: AbortSignal): Promise<InboundReport>;
}

interface IssueSource extends InboundSource, ReportSource {
  // a tracker
  hasLabel(label: string, signal: AbortSignal): Promise<boolean>;
  addLabel(label: string, about: string, signal: AbortSignal): Promise<void>; // only `setup`, after a yes
}

interface TicketSource extends InboundSource, ReportSource {
  // Jira: a person picks a ticket and reads it (ADR-0066)
  tickets(signal: AbortSignal): Promise<readonly WaitingTicket[]>; // ref, title, priority
  check(signal: AbortSignal): Promise<{ readonly limited: boolean }>; // fails when it cannot read here; limited: a token with scopes
}

interface TicketBoard {
  // writes to a ticket (ADR-0067); every call can be made again and leaves one of each
  closed(signal: AbortSignal): Promise<string | undefined>; // why nothing may be written in this project
  statuses(signal: AbortSignal): Promise<readonly TicketStatus[]>;
  state(ref: string, signal: AbortSignal): Promise<TicketState>;
  move(ref: string, way: StatusChange, signal: AbortSignal): Promise<'done' | 'elsewhere' | 'no-way'>; // from, to; elsewhere: a person moved it meanwhile
  comment(ref: string, own: OwnComment, text: string, signal: AbortSignal): Promise<string>; // its mark and id; gives the id
  attach(ref: string, name: string, text: string, signal: AbortSignal): Promise<void>;
  link(ref: string, mark: string, link: TicketLink, signal: AbortSignal): Promise<void>;
}

type Issue = Pick<InboundReport, 'ref' | 'title' | 'body' | 'url'> &
  Partial<Pick<InboundReport, 'labels' | 'type' | 'priority' | 'remarks' | 'remarksLeft' | 'attachments'>>;

// fit to work on; says nothing about who wrote it
function readIssue(source: InboundSource, ref: string, signal: AbortSignal): Promise<InboundReport>;

function admitIssue(source: InboundSource, ref: string, signal: AbortSignal): Promise<Issue>;
function issueFile(issue: Issue, nonce?: string): string; // issue.md with the issue block
```

`waitingAt(source, signal)` (inside the spine) checks the form of each event and gives each once, in the source's order. `readIssue` refuses (`IssueRefusedError`) an issue that is closed, lacks the `factory` label, is longer than `INBOUND` allows (GitHub's own sizes), has no usable https link or is marked as a duplicate; `admitIssue` also one opened by someone who may not start work. `GhIssueSource({ executable, repo, env })` runs `gh` by absolute path without a shell, in an empty temporary folder, always naming the host (`--repo github.com/owner/name`, `api --hostname github.com`; the repository from the project's `origin` on github.com), without `GH_HOST` and `GH_REPO`, and refuses an answer whose link is not an issue of that repository; errors name the command only. Every adapter passes `src/testing/inbound-source-contract.ts`, a tracker also `issue-source-contract.ts`.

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

interface TicketNews {
  // which tickets a webhook told of (ADR-0068): the number of the newest change; undefined without an answer
  latest(refs: readonly string[], signal: AbortSignal): Promise<ReadonlyMap<string, number> | undefined>;
}
```

`new Spine(store, clock, observer?)`; the orchestrator uses the spine's observer. `HubReporter` is the observer that turns changes into events; `HubSender` saves them in the `EventOutbox` and sends them in the background; `FactoryWiring.hub` holds the sink and the ticket news, which share one `HubClient` and its sign-in, undefined when no hub is set up. Use: `docs/runbooks/hub-events.md`.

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
