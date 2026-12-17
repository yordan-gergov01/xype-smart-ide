# XYPE IDE: delivery plan

Status: approved by the owner on 2026-12-16 (the factory pivot, ADR-0040). Requirements: [PROJECT_BRIEF.md](PROJECT_BRIEF.md). Phases 0–2 built the old concept; what remains of it is the hub's auth, health, TLS and compose stack.

## 1. Verified facts (2026-12-16)

| Area | Fact | Source |
|---|---|---|
| Headless Claude Code | `claude -p` with `--output-format json`/`stream-json` (stream-json needs `--verbose`), `--max-turns`, `--max-budget-usd`, `--permission-mode`, `--allowedTools`/`--disallowedTools`, `--append-system-prompt-file`, `--agents`, `--model`, `--session-id`/`--resume`, `--json-schema`, `--bare` | Claude Code docs: CLI reference, headless mode |
| Result fields | `session_id`, `total_cost_usd` (a client-side estimate), `num_turns`, `is_error`, `subtype` (`error_max_turns`, `error_max_budget_usd`, …) | Claude Code docs: headless mode, costs |
| Hooks | Run in `-p` mode unless `--bare` is passed | Claude Code docs: hooks |
| Worktrees | `-w` names its branches `worktree-<name>`, so the spine creates its own | Claude Code docs: CLI reference |
| Account terms | Third parties may not offer Claude.ai login or route requests through users' Pro/Max plans; a user may sign in to the unmodified binary with their own plan; an app that spawns the CLI is not addressed | Claude Code docs: legal and compliance |

Re-check these before each phase that depends on them; flags change between releases.

## 2. Phases

Every phase ends at ⛔ with the report from brief §9.

| Phase | Content | Slices | Done when |
|---|---|---|---|
| **3 Foundations** | Cleanup, new brief, ADRs, spine, pack, `.factory/` for this repo | 3.1 cleanup and CI repair; 3.2 brief, plan, ADRs 0040–0046, rules; 3.3 state machine, `job.json` and CLI; 3.4 runner seam, fake `claude` and a Node network guard for vitest; 3.5a the pack's stage guard (a fail-closed hook confining agents to their worktree and refusing the human commands and writes to `.factory/`, the pack's inline settings with `--setting-sources user`, and a fixed deny list callers cannot remove), before any agent runs; 3.5b `init` and `.factory/` here; 3.6 gate and risk rules | `xype-factory` creates a job and walks it through the stages with the fake runner; CI green |
| **4 Core loop** | Real jobs in this repo, from GitHub Issues to a PR | 4.1 GitHub intake (`gh`, label); 4.2 intake and spec-writer with approval; 4.3 builder in a worktree with the gate loop; 4.4 reviewers, refuter and risk; 4.5 PR with evidence and the required check; 4.6 the Factory panel in the IDE, from the job files | Five real issues reach a PR; the owner approves and merges from the IDE |
| **5 Hub and dashboard** | Metadata-only run store, board, time and cost | 5.1 schema and event API; 5.2 the spine sends events; 5.3 React dashboard (Board, Spending, Cycle time); 5.4 embedded in the IDE | One job is visible live in the browser and in the IDE |
| **6 Inbox and intake** | Jira, Slack, Sentry; proposal → confirmation → ticket | 6.1 inbox; 6.2 Jira; 6.3 Slack; 6.4 Sentry | A proposal from Slack becomes a ticket only after confirmation |
| **7 Verification** | Playwright verifier after deploy, nightly explorer | 7.1 verifier; 7.2 explorer → proposals | Acceptance criteria are checked in a browser |
| **8 Standalone IDE** | Code-OSS fork, branding, `xype-ai` built in, installer | fork scripts, `product.json`, themes from design tokens, home, Windows installer | XYPE IDE installs on a clean Windows machine and runs the factory |
| **9 Measurement** | Scorers, weekly retro → PRs to the factory, benchmarks on our own jobs, comparison with plain prompting | | The retro proposes changes and a human approves them |
| **10 Expansion** | Many projects, maintenance scans, trust levels (auto-merge for low risk), team features, hub agents with an API key (needs approval) | | |

Dependencies:
- Phase 4 needs the owner's own Claude Code login; the factory never runs on anyone else's account.
- The design tokens are needed first by the dashboard (Phase 5).
- `xype-ai` runs in the Extension Development Host of stock VS Code until Phase 8.

## 3. Follow-ups carried over

- Encryption at rest for the Postgres volume, and Docker secrets (`*_FILE`) instead of environment passwords, before hosting.
- Behind a hosted load balancer, set `set_real_ip_from` in the edge proxy so the per-IP auth limit (ADR-0014) sees client addresses.
- Redis evicts with `allkeys-lru`, so under memory pressure a rate-limit bucket could be evicted and fail open for that key (ADR-0014); revisit the eviction policy before hosting.
- The spine's composition root must abort running stages on SIGINT and SIGTERM, so a stopped spine leaves no `claude` running on the user's quota.
- A CI job without network egress would also cover child processes, which the test guards do not.
- Coverage for the TypeScript packages is not measured yet (needs a vitest coverage provider, a new dev dependency); add it with the first package that reaches Phase 4.
- A sandbox for stage runs that confines shell writes to the worktree.
- Before the spine pushes: run its git calls with `core.hooksPath` empty and `core.fsmonitor` off, push to a URL and refspec the spine holds, and check the remote and config after each stage.
- Before the first real job: after each stage and gate run the spine compares the shared git folder's hooks and config, the SHAs of `master`, every `factory/*` branch and the remote-tracking refs, and a digest of the job file with a snapshot taken before, records the worktree's HEAD and tree at `gate.passed` and refuses later stages if they changed, and fails the job on any change (shell commands and the gate's checks are not confined to the worktree).
- Load `tools/paid_api_hosts.txt` into the stage guard, so stage runs keep the paid-host guard the project's own hooks give interactive sessions.
- A sandbox for the gate too: a job-local home folder (no credential files), no network, and on Windows a job object so leftovers of the checks end with the gate.
- Phase 4's diff for the rule band lists both sides of renames, deletions and untracked files, unquoted (`--no-renames -z`), and the spine writes the base commit's `checks.sh` fresh for each gate run.
- CI's path filter (`ci.yml`, `changes` job) reads `git diff --name-only` without `core.quotePath=false`, so a server change only in a file with a non-ASCII name could skip the Python job; `.factory/checks.sh` already handles it.
- The gate needs `server/.venv` in a job's worktree for server changes; until the orchestrator provides it, such changes fail the gate on purpose.
- Phase 3's exit criterion (a job walked through every stage with the fake runner) needs the orchestrator; it moves to the start of Phase 4 unless the owner decides otherwise.
- Before the first real job the owner runs the stage guard check (`docs/runbooks/stage-guard-check.md`).
- Risk band in 3.6: store the rule band before the assessor runs, so "may only rise" compares against it.
- Review accepted vulnerabilities in `osv-scanner.toml` before they expire (first: 2027-01-31).

## 4. Risks

| # | Risk | Impact | Mitigation |
|---|---|---|---|
| R1 | Anthropic's terms do not say whether an app that spawns the user's CLI counts as routing their plan | High | Personal use and dogfooding only; written clearance before a public release (ADR-0041) |
| R2 | `claude` CLI flags or the stream-json format change between releases | Medium | One runner adapter behind a seam, a contract suite against recorded sessions, the CLI version recorded per job |
| R3 | `total_cost_usd` is an estimate, not a bill; on a subscription it means usage, not money | Medium | Label it "estimated cost"; enforce limits with turns and budget caps |
| R4 | Prompt injection through issue bodies, comments or fetched pages | High | The `factory` label as trust boundary, external text quoted as data, the pack's stage guard, agents never push, human spec approval and merge |
| R5 | 8 GB RAM on the dev machine with 3 parallel `claude` processes, the IDE and the hub | Medium | Parallelism configurable (default 3, lower locally), the hub's compose stack kept small (ADR-0034) |
| R6 | Agents approve their own work | High | Separate review agents per lens, a refuter, rule-based risk that agents may only raise, required evidence check, human merge |
| R7 | Code-OSS fork build is heavy (toolchain, RAM, upstream churn) | High | Phase 8 only; build on CI runners; minimal patches |
| R8 | Accidental real Claude or paid API call in tests or CI | High | Fake runner, network guards in the Python and Node tests (the Node one also refuses to start `claude`), billing variables dropped and API-key sessions stopped by the runner, the pre-bash hook, the paid-config guard (ADR-0012) |

## 5. Assumptions

- Development on Windows 11 with Docker Desktop, 8 GB RAM.
- One team at first; `team_id` exists from day one.
- English for code, docs and commits; the agent chats with the owner in Bulgarian.
- `master` is the default branch.
