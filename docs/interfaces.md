# Core interfaces

Every external dependency sits behind one of these. Each has a real adapter, an in-memory fake and a shared contract suite (brief §7.2). Callers import only the interface; adapters are wired in the composition roots (rule 03). Layout: ADR-0006.

Conventions:
- Async everywhere on I/O. Pure computation stays sync.
- Python domain values are frozen `dataclass(slots=True)`; TypeScript values are `readonly`.
- Errors are typed per module, all subclasses of the module's base error (`XypeError` in Python).

## Where each interface lives

| Area | Interface(s) | Location | Status |
|---|---|---|---|
| Shared | `XypeError`, `DependencyUnavailableError`, `Clock` (+ `SystemClock`), `SecretBytes` | `server/common_lib/errors.py`, `clock.py`, `secret_bytes.py`; `FakeClock` in `tests/support` | implemented |
| auth | `CredentialVerifier`, `UserStore`, `RefreshTokenStore`, `RateLimiter`; values `Principal`, `Credential`, `AccessClaims` | `backend/services/auth/` (seams), `backend/dal/auth/` (adapters), `common_lib/auth.py` (values and errors) | implemented |
| health | `DependencyProbe` | `backend/services/health/`; adapters in `backend/dal/health/` | implemented |
| observability | `Metrics` | `common_lib`, with the first factory metrics (ADR-0011) | planned (5) |
| runner | `ClaudeRunner` | `packages/factory-spine/src/runner.ts` (ADR-0041); `ClaudeProcessRunner` adapter, `FakeRunner`, `fake-claude.mjs` and the contract suite in `src/testing/` | implemented |
| jobs | `JobStore`, `Clock`; `Spine` on top | `packages/factory-spine/src/` (ADR-0042); `FsJobStore` adapter, `MemoryJobStore` and `FakeClock` in `src/testing/` | implemented |
| gate | `Gate` | `packages/factory-spine` | planned (3.6) |
| risk | `RiskRules` | `packages/factory-spine` (ADR-0044) | planned (3.6) |
| issues | `IssueSource`; `admitIssue`, `issueFile` | `packages/factory-spine/src/issues.ts` (ADR-0042); `GhIssueSource` adapter, `MemoryIssueSource`, `fake-gh.mjs` and the contract suite in `src/testing/` | implemented (GitHub; Jira in Phase 6) |
| code host | `CodeHost` | `packages/factory-spine/src/code-host.ts` (ADR-0042); `GhCodeHost` adapter, `MemoryCodeHost`, `fake-gh.mjs` and the contract suite in `src/testing/` | implemented (GitHub) |
| browser checks | `BrowserChecker`, `BrowserExplorer` | `packages/factory-spine/src/browser-checker.ts` (ADR-0052); `PlaywrightChecker` adapter, `FakeBrowserChecker` and the contract suite in `src/testing/` | implemented |
| proposals | `ProposalHost` | `packages/factory-spine/src/proposal-host.ts` (ADR-0052); `GhProposalHost` adapter, `MemoryProposalHost`, `fake-gh.mjs` and the contract suite in `src/testing/` | implemented (GitHub) |
| events | `EventSink` (the hub, or nothing) | `packages/factory-spine` (ADR-0045) | planned (5.2) |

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

## overlay and config (ADR-0043)

```ts
// factory-pack
function overlayFiles(): readonly { name: string; content: string; executable: boolean }[];
function defaultConfig(): OverlayConfig;   // pack, parallel_jobs, review_rounds, stages
const PACK_VERSION: string;

// factory-spine
function initProject(root: string, files: readonly OverlayFile[]): Promise<string[]>;
// OverlayExistsError, UnsafePathError; writes nothing when it refuses
function parseFactoryConfig(text: string): FactoryConfig;   // ConfigInvalidError
```

`xype-factory init [--root <dir>]` writes `.factory/config.json`, `checks.sh` (fails until filled in) and `README.md`, and adds `.factory/jobs/` to `.gitignore` when missing. Spec: `.claude/specs/factory-pack/init.md`.

## gate and risk (ADR-0044)

```ts
interface GateRun { checksFile: string; cwd: string; timeoutMs: number }   // absolute; checksFile outside cwd
interface GateResult { passed: boolean; exitCode: number | null; timedOut: boolean; durationMs: number; log: string }
interface GateRunner { run(gate: GateRun, signal: AbortSignal): Promise<GateResult> }
function parseRiskRules(text: string): readonly RiskRule[];               // RiskRulesInvalidError
function ruleBand(paths: readonly string[], rules: readonly RiskRule[]): { band: RiskBand; reasons: readonly string[] };
```

`ShellGate({ shell: { file, args }, env })` is the adapter, `FakeGate` the fake; both pass `src/testing/gate-contract.ts`. `log` stays local. `gate.passed` carries `band`; `job.ruleBand` keeps the highest, and `risk.assessed` below it is refused. Spec: `.claude/specs/factory-spine/gate-risk.md`.

## jobs (ADR-0042)

```ts
interface JobStore {
  create(job: Job): Promise<void>;          // JobExistsError
  get(id: string): Promise<Job>;            // JobNotFoundError, JobFileInvalidError
  list(): Promise<readonly Job[]>;          // oldest first
  update(id: string, change: (job: Job) => Job): Promise<Job>;  // one locked step; JobLockedError
}
```

Every method refuses an id other than `issue-<n>` (`InvalidJobIdError`) before it touches storage. `Spine.send(id, event)` is `update` with the transition table (`applyEvent`).

## issues (ADR-0042, slice 4.1)

```ts
interface IssueRecord {                // as the source reports it
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly url: string;
  readonly open: boolean;
  readonly labels: readonly string[];
  readonly author: string;             // login of the person who opened it
}

interface Issue {                      // admitted
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly url: string;
}

interface IssueSource {
  labelled(label: string, signal: AbortSignal): Promise<readonly number[]>;  // open, at most 100
  get(issue: number, signal: AbortSignal): Promise<IssueRecord>;            // IssueSourceError if missing
  canWrite(login: string, signal: AbortSignal): Promise<boolean>;           // write, maintain or admin
}

function admitIssue(source: IssueSource, issue: number, signal: AbortSignal): Promise<Issue>;
function issueFile(issue: Issue, nonce?: string): string;                    // issue.md with the issue block
```

`admitIssue` refuses (`IssueRefusedError`) an issue that is closed, lacks the `factory` label, exceeds GitHub's sizes, has no https link, or was opened by someone without write access. `GhIssueSource({ executable, repo, env })` runs `gh` by absolute path without a shell, in an empty temporary folder, always naming the host (`--repo github.com/owner/name`, `api --hostname github.com`; the repository from the project's `origin` on github.com), without `GH_HOST` and `GH_REPO`, and refuses an answer whose link is not an issue of that repository; errors name the command only. Both adapters pass `src/testing/issue-source-contract.ts`.

## runner (ADR-0041)

```ts
interface StageRun {
  readonly prompt: string;             // written by the spine; untrusted text stays in files
  readonly systemPromptFile?: string;  // --append-system-prompt-file
  readonly model: string;
  readonly permissionMode: 'default' | 'acceptEdits' | 'plan' | 'dontAsk';
  readonly allowedTools: readonly string[];
  readonly disallowedTools: readonly string[];
  readonly maxTurns: number;
  readonly maxBudgetUsd: number;
  readonly cwd: string;
}

interface StageResult {                // metadata only
  readonly sessionId: string;
  readonly claudeCodeVersion: string | null;
  readonly subtype: string;            // success, error_max_turns, error_max_budget_usd, ...
  readonly isError: boolean;
  readonly numTurns: number;
  readonly durationMs: number;
  readonly estimatedCostUsd: number;   // total_cost_usd, an estimate
}

interface ClaudeRunner {
  run(stage: StageRun, signal: AbortSignal): Promise<StageResult>;
}
```

`ClaudeProcessRunner({ executable: { file, args }, env })` spawns `claude -p --output-format stream-json --verbose` without a shell, always with the pack's stage guard (below); an error stop (max turns, budget) is a result with `isError`, a session without a result is `RunnerError`, an abort is `RunnerAbortedError`, and a refused argument or an API-key session is `RunnerRefusedError`. `FakeRunner` replays a recording in-process; both pass `src/testing/runner-contract.ts`.

## stage guard (ADR-0041, ADR-0043)

```ts
// factory-pack
interface StageGuard {
  readonly settings: string;          // inline JSON for --settings
  readonly deny: readonly string[];   // FIXED_DENY, appended to --disallowedTools
}
interface StageGuardOptions {
  readonly worktree: string;          // absolute; the hook confines file tools to it
  readonly node?: string;             // absolute; defaults to process.execPath
}
function stageGuard(options: StageGuardOptions): StageGuard;  // PackError when a path is relative or the hook fails its self-test
```

Every stage run gets `--setting-sources user --settings <json> --strict-mcp-config` and the fixed deny rules. The hook (`src/hooks/stage-guard.mjs`) reads the PreToolUse JSON on stdin and exits 0 (allow) or 2 (deny, a short reason on stderr that never repeats the call); anything it cannot read is denied. Whether Claude Code loads `--settings` and its hooks this way is pending the owner's check (`docs/runbooks/stage-guard-check.md`). Spec: `.claude/specs/factory-pack/spec.md`.
