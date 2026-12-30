# Privacy model

What each part of XYPE may hold, what it never holds, and the limits of these guarantees. Brief §5, rule 07. Decisions: ADR-0011 (metadata-only logs), ADR-0014 (credentials), ADR-0041 (runner and accounts), ADR-0045 (metadata-only hub).

## Where code goes

Code does leave the developer's machine: the user's own Claude Code sends what its agents read to Anthropic, under the user's own account and Anthropic's terms. XYPE does not change that and cannot. XYPE itself never receives code: the spine runs locally, and the hub gets metadata only.

## Where data lives

| Place | Holds | Never holds |
|---|---|---|
| The project's working tree and worktrees | Code, the overlay `.factory/` | — |
| `.factory/jobs/<id>/` (git-ignored) | `job.json`, intake, spec, build notes, reviews, evidence drafts, stage logs, what the last run did (tools, and names of files and commands, never contents), browser checks and their results | Claude credentials; the test account's name or password; text, pictures or addresses of the pages a browser check saw |
| The pull request | The code change as one commit; the evidence record: the approved spec, stages, verdicts, coverage, findings, risk reasons | Transcripts, the gate's log, earlier builds; the user's own folder names are replaced in the evidence (best effort), not in the code |
| Claude Code (the user's) | Its own session transcripts and credentials, in its own config folder | — (XYPE never reads its credentials; Claude's own sign-in token in the environment is passed to `claude` unread; variables that name a sign-in to anything else are not passed on) |
| The IDE's own windows: *Setup*, the home page, the account menu and the messages around a sign-in | The address of the signed-in Claude account, in memory only, as `claude auth status` names it. Another extension installed in the IDE could ask `xype.factory.claude` for it | The address in a file, a log, the command line's output or the hub |
| Anthropic | What the user's Claude Code sends, under the user's terms | — |
| `~/.xype/models/` | The model names a person chose, per project | — |
| `~/.xype/hub-outbox/`, only when a hub is set up | Factory events the hub does not have yet: the metadata of the next row | The client secret, tokens, anything the hub may not hold |
| Hub Postgres | Teams, users, client-secret and refresh-token HMACs; repository names (`owner/name`), issue and PR numbers, who reported a job, stages, agent and model names, verdicts, risk bands, times, estimated cost; counts of tool calls, repeated requests and tokens, a digest of an agent's instructions, Claude Code's version, a box's memory and processor time, how many findings a review had by severity, whether a document's form was right, the kind of a trouble (ADR-0064); from Phase 6 inbox proposals | Code, file names, specs, reviews, transcripts, prompts, issue bodies |
| The dashboard's browser tab | The hub's metadata while it is open, and the session's tokens, both in memory only. The page's address names the view, the filters (a repository, an agent, a model) and the id of a job, so the browser's history keeps those, also after signing out | Anything in browser storage or cookies; tokens or secrets in an address. The person's own password manager may keep the client secret |
| The IDE's dashboard (ADR-0054) | In the IDE's encrypted storage, with a key from the system: the hub's address, the client id and the client secret, until the person signs out. In memory: the tokens, in the extension, and the hub's metadata, in the open tab. The client secret passes through the tab while it is typed | Tokens on disk or in the page; the secret in settings, files or logs |
| Hub Redis | Rate-limit counters keyed by user id, and login-failure counters keyed by an HMAC of the client id | Anything else |
| Logs, traces, metrics | Ids, stages, sizes, latencies, counts, fixed error codes | Bodies, code, names, specs, reviews, tokens |

## Honest limits

- **The IDE's own connections.** XYPE Factory sends no telemetry or crash reports and has no update service (ADR-0048). Searching for, installing or updating an extension contacts open-vsx.org; the IDE also reads the Eclipse Foundation's list of malicious extensions from GitHub. Editing JSON downloads the schemas a file or the schema catalogue names (`json.schemaDownload.enable` turns that off). Lookups of package names at npm are off by default. Extensions a user installs follow their own rules.
- **Anthropic sees code.** Everything a stage's agent reads goes to Anthropic through the user's Claude Code. Projects that must not leave the machine cannot use the factory.
- **Job files are plaintext on disk.** `.factory/jobs/` holds specs and reviews in clear on the developer's machine; disk encryption is the user's.
- **Repository names.** The hub stores each project's `owner/name` and the issue and PR numbers, and derives the links. A name can reveal something about a project. The hub accepts only `owner/name` in GitHub's characters, but cannot tell that from a short `folder/file`; the spine takes it from the git remote. Issue titles are not stored.
- **The hub's client secret, for reporting jobs,** is only in the user's environment (ADR-0053): the spine writes it nowhere and gives it to no program it starts. A program with the user's rights, a stage's shell included, can still try to read it from the spine's process or from where the user keeps it. It opens the team's job metadata, nothing else. Such a program could also report false events in the user's name.
- **Every project counts.** With a hub set up, every factory project worked on in that environment is reported.
- **A team sees its team.** Every member reads all of the team's jobs, costs and times. The hub keeps which user reported a job, but its API does not show it.
- **The hub's client secret, for the dashboard in the IDE,** is saved by the IDE after a sign-in. Programs with the user's rights can try to read it. With it one reads the team's metadata and reports false job events in the user's name; `rotate-secret` ends it (ADR-0054).
- **Revocation window.** A disabled user's access token stays valid for up to 15 minutes (ADR-0014).
- **Memory wiping** of credentials is best effort in Python (`server/common_lib/secret_bytes.py`).
- **Settings in the worktree.** Stage runs are set to load only the user's settings and the pack's, so a worktree's `.claude/settings.json` should not be able to pick a provider or endpoint, and the pack blanks those variables over the user's own. This rests on undocumented behaviour until the owner's check with the real `claude` (ADR-0041).
- **Agents have no shell.** The guard keeps agents' file tools inside their worktree and away from job files, git internals, Claude Code settings, `.env` files and the Claude Code config folder, and refuses every other tool. Commands run only in a closed Docker box that has nothing of the machine: no folder, no environment variable, no sign-in, no network (ADR-0058).
- **The gate runs agent-written code** in the same kind of box. While `install.sh` runs, the box reaches the package registries named in `box.json` and nothing else. A steered agent could then send the project's code, and nothing of the person's, out through a registry, since anyone can upload to one with an account of their own. The box's image, a copy of the project's two commits and its libraries are on Docker's disk; the copy goes when the step ends. The log stays in the job folder.
- **Browser checks act on a deployment.** After a merge the verifier's checks open the configured address in a browser on this machine and click and type there (ADR-0052); `check-preview` does the same before the merge at the pull request's address and shows on the commit how many criteria passed (ADR-0056). The browser reaches no other address. Results hold a step number and a fixed word, never what the page shows. The steps themselves are the agent's: values shaped like a known sign-in are refused, others are not recognised.
- **The test account** for the browser checks stands in the Windows Credential Manager, one entry per project and set of addresses, until `forget-test-account`. It goes from there to the check's program through its standard input and into the sign-in page of the configured addresses, nowhere else: no file, log, report, agent, hub or GitHub. Other programs of the same person can read the entry, and the deployment gets the password, so it must be an account for tests only (ADR-0056).
- **What is typed into the IDE.** The test account's password and the short code of GitHub's sign-in pass through the IDE's extension host, which the person's other extensions share; the code also goes to the clipboard, where any program can read it. Neither is written to an output, log or file, and the code is useless without the person's yes on GitHub's own page (ADR-0062).
- **The explorer reads pages.** `explore` sends what the test deployment's pages show (roles, names, texts, no field contents) to Anthropic through the user's Claude Code, and parts of it can stand in the issues it proposes, which are public when the repository is. The address and the person's folders are replaced, and known sign-in shapes stop a page or a proposal; personal data is not recognised, so the deployment should hold none (ADR-0052).
- **The retro reads job files.** `retro` sends reviews, logs of failed checks, the person's notes, browser check reports and the `.factory/` settings of the last jobs to Anthropic through the user's Claude Code, and proposes issues from them, which are public when the repository is. The agent is told not to copy from the files, but code cannot recognise a copied line; the person reads each issue in full before it is created (ADR-0057).
- **Agents and untrusted text.** An issue body can try to steer an agent. The label boundary, quoting, least-privilege tools and human approval limit the damage; they do not make injection impossible (plan R4).

## How it is checked

- `server/tests/unit/common_lib/test_models_privacy.py`: every text, JSON or array column is on a reviewed allow-list with the reason it is metadata; no byte columns exist.
- `server/tests/unit/backend/test_privacy.py`: secrets in bodies, queries, paths and headers never reach logs, spans or error responses.
- `server/tests/unit/backend/test_events_api.py`: the event API refuses unknown fields and free text without echoing or logging them; the database CHECKs every text column of the run store again.
- `packages/factory-spine/src/cli-hub.test.ts`: a whole job reports no issue text, spec, path or session id; without a hub nothing is written or sent.
- `server/tests/unit/backend/test_jobs_api.py`: another team's jobs are invisible on every route, and job data reaches no log, span or metric.
- The Python and Node network guards (the Node one also refuses to start `claude`), the pre-bash hook and the paid-config guard keep tests and CI away from Anthropic (ADR-0012, ADR-0041).
- The runner returns metadata only (session id, version, subtype, turns, duration, estimated cost); it never keeps the agent's text, and keeps a short stderr tail only in a local error.
