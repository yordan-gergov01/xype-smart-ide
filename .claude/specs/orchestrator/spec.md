# Spec: orchestrator, worktrees and the user's Claude sign-in (slice 4.0)

Implements brief §2.9, §3.1–§3.7, §4.5 and ADR-0041/0042. Builds on the state machine (spec `factory-spine`), the runner seam, the stage guard, the gate and the risk rules.

## Commands

| Command | Who | What |
|---|---|---|
| `xype-factory run <id>` | person, interactive terminal | Checks the Claude sign-in, shows the stages with models and caps, asks `y/N`, then runs the job until it waits for a person, needs a person, or ends |
| `xype-factory login` | person | Starts `claude auth login` in this terminal; the sign-in happens in Anthropic's own flow |
| `xype-factory auth` | anyone | Prints whether `claude` is found and the sign-in method (`claude.ai`, `none`, …); nothing else |

`run` refuses without an interactive terminal, without `claude`, or with any sign-in method but `claude.ai` (API-key mode stays off, ADR-0041). Ctrl+C stops the running stage; even when `claude` or the checks end normally after it, no event is sent, the job stays where it was and `run` continues it. The plan shown before the question comes from the committed config with the person's model choices in it (ADR-0043) and writes nothing; the job starts from the base commit shown there. SIGTERM stops like Ctrl+C. `cancel`, `merge` and `mark-merged` remove the job's worktree.

## Finding `claude`

In order: `XYPE_CLAUDE_PATH` (must be absolute), the native installer's place (`~/.local/bin/claude`, `claude.exe` on Windows), then absolute `PATH` entries (relative entries and `.` are skipped). `.cmd`/`.bat` launchers are skipped (the runner refuses them). The sign-in status comes from `claude auth status` run with the runner's environment (billing variables removed); the spine reads only its exit code and `authMethod`, never prints or stores the rest, and never reads credentials.

## Worktrees

- One per job: `<xype home>/worktrees/<project folder name>-<8 hex of its path>/<id>` on branch `factory/<id>`, from the project's `HEAD` at the first `run` (the base commit). `<xype home>` is `XYPE_HOME` or `~/.xype`.
- The overlay is read from the base commit (`git show <base>:.factory/…`), never from a worktree: `config.json`, `risk.json`, `checks.sh` and `agents/*.md`. A copy goes to `.factory/jobs/<id>/base/`, outside the worktree, and the gate runs that `checks.sh`.
- `.xype-in/` and `.xype-out/` are excluded through the common git folder's `info/exclude`. A build whose commits add either is a failed stage.
- The worktree is removed when the job is done or rejected; the branch stays.
- Tests use real git in temporary repositories (no network); there is no fake, because every orchestrator test needs real commits.

## Stage input and output

Agents cannot read `.factory/` (stage guard), so before every agent run the spine empties and rewrites `<worktree>/.xype-in/` and empties `.xype-out/`. After the run it reads only the expected file from `.xype-out/`, refuses links, non-files, empty or oversized files (256 KiB) and a wrong first line, and copies it into the job folder. A missing or invalid file is a failed stage (`stage.failed`, needs-human).

Every agent of a job also gets `project-docs.md`: the documentation files of the base commit (README, `CLAUDE.md`, `AGENTS.md`, contributing and editor rules first, at most 15 of them, then more rules, the rules of one part of the project, the project's own AI agents and skills, `docs/`, and files next to the code), found by the spine on every run. The pack adds the instruction to read it first to each of their prompts. `intake.md` must name at least one listed file under "Project docs", or intake is asked once more and then fails.

| Stage | Agent(s) | Inputs in `.xype-in/` | Output → job folder | First line |
|---|---|---|---|---|
| intake | intake | `issue.md`, `owner-notes.md` once the person wrote any | `intake.md` | `DECISION: accept\|needs-info\|reject` |
| spec | spec-writer | `issue.md`, `intake.md`, `owner-notes.md`, and `previous-spec.md` after the person sent a spec back | `spec.md` | `# ` title |
| build | builder | `spec.md`, `gate.log` after a failed gate, and `review/` while a review's changes are open | `build.md`, plus changed files, which the spine commits on `factory/<id>` | — |
| review | reviewer-code, -tests, -security, -ux by band | `spec.md`, `build.md`, `changes.diff`, `changed-files.txt`, and `previous/` (the last round's reviews and answers) from round two | `round-N/review-<lens>.md` | `VERDICT: PASS\|CHANGES` |
| review | refuter (only for a blocker or a major) | the round's lens reviews, `spec.md`, `changes.diff`, `changed-files.txt` | `round-N/refute.md` | `VERDICT: PASS\|CHANGES` |
| risk | risk-assessor | `spec.md`, `build.md`, `rule-band.md`, `read-first.md`, `changes.diff`, `changed-files.txt`, and `contested.md` when there is one | `risk.md` | `BAND: low\|medium\|high` |

- Lenses: low → code, tests; medium → adds security, and ux when a screen changed (by file extension); high → all four on the review stage's high-risk model. The band is the job's rule band.
- The spine counts the refuter's answers (section below). CHANGES sends the job back to build (at most 2 rounds, then needs-human, from the state machine).
- The risk band sent is the higher of the assessor's band and the rule band: the assessor may only raise (ADR-0044).
- Gate: the base copy of `checks.sh` with `XYPE_BASE_SHA`, on the build's commit in a new closed box, so nothing uncommitted or ignored helps it pass; the log goes to `gate.log`. A pass sends `gate.passed` with the higher of the job's band and the rule band of `git diff --name-only <base> HEAD` over the pack's rules plus the overlay's, or high when the change opens an escape hatch. After three corrections, a failure a build did not change, or checks that ran out of time, the stage fails (ADR-0061).
- A build that changes nothing, or whose branch no longer contains the base, fails the stage.
- After every agent the worktree must be on `factory/<id>` at the same commit, and unchanged unless the agent is the builder. The gate's commit is recorded as `gate-head`; review and risk fail on any other HEAD.
- `changes.diff` is `git diff <base> HEAD`, cut at 200 KiB.
- Around every step and between steps the integrity check compares the shared git folder's hooks, config, HEAD and `info/` files, the worktree's git link, every ref but `factory/<id>` and those others move (remote-tracking, prefetch, stash), every job folder file the spine did not write, and the watched user-level files; a change fails the stage and leaves `integrity-hold.txt`, which makes `run` refuse until a person deletes it (slice 4.0b). A job whose folder was touched is held too; every decision on a held job but `cancel` is refused (slice 4.6), and `runs.jsonl` must hold exactly the lines the spine wrote.
- Each agent run, and each run of the checks, appends two metadata lines to `runs.jsonl`: when it begins, and at its end (stage, agent, session id, turns, cost, duration, outcome); never text.

## Intake from GitHub (slice 4.1)

- `create <n>` asks the project's `IssueSource` (GitHub through `gh`) for issue `<n>`; `admitIssue` refuses it unless it is open, labelled `factory`, within the factory's sizes, linked over https, and opened by someone with write, maintain or admin access. Only writers can edit an issue's text, so neither a label added by a triager nor an issue template's label lets an outsider's text in.
- The title and body are written once into `issue.md`, between `<<<ISSUE-TEXT <nonce>>>` and `<<<END ISSUE-TEXT <nonce>>>`; the nonce is 128 random bits per job, and text that contains it is refused. Comments never enter.
- `gh` runs by absolute path, without a shell, in an empty temporary folder, always naming the host and repository (`--repo github.com/owner/name` from the project's `origin`, read through the spine's git; `api --hostname github.com`), without `GH_HOST` and `GH_REPO`; its output is parsed strictly and never printed, and an answer whose link is not an issue of that repository (another repository, a pull request) is refused.
- `watch` needs an interactive terminal and a subscription sign-in; it shows the plan and the base commit once and asks y/N. It then polls every 60 s; each open `factory` issue without a job is admitted, created and run up to spec approval from that base, one at a time, at most five per watch. A refused issue is reported and skipped until the next watch; an issue that could not be read is tried again at the next poll and skipped after three failed reads; a failed poll is reported and retried, and after 10 failed polls in a row the watch stops; any error from a run (a hold, a stop, a sign-in problem) ends the watch.
- Agents never get `GH_TOKEN`, `GITHUB_TOKEN` or the enterprise forms, and the stage guard already refuses `gh`.

## Intake, spec and the person's decisions (slice 4.2)

- **Checked documents.** After the first line the spine checks the sections (`stage-docs.ts`); a missing or empty one fails the stage. `intake.md`: `accept` needs Summary, Project docs, Affected areas and a Risk guess that starts with a band; `needs-info` needs Project docs and numbered Questions; `reject` needs a Reason. `spec.md`: Problem, Scope, Out of scope, Acceptance criteria (numbered, no number twice), Properties, Interfaces (or `None: <reason>`), Open questions. Headings inside code fences do not count, a section may not appear twice, and ordinary Markdown variants (letter case, bold numbers, `1)`) pass. A refused document is asked for once more with the reason (slice 4.4).
- **Properties.** Numbered (`P1. ...`) and required when intake guessed medium or high; at low risk `None: <reason>` is enough. Of two bands in the guess the higher counts. The guess decides only this; the band comes from the rules on the real diff.
- **Approval is of a text.** `approve-spec` shows the spec with control, invisible and unusual space characters as visible codes, and asks y/N with the number of lines shown. A document over 400 lines or 32,768 characters is refused before anyone reads it. The approval is refused if the file changed meanwhile. The text's sha256 is kept in `spec-approved`; build, review and risk fail on any other text.
- **Sending back.** `request-spec-changes` asks what should change; an empty answer changes nothing. The words go to `owner-notes.md` and the sent-back text to `previous-spec.md`, which a later refused spec cannot replace; the spec writer gets both.
- **Answering intake.** After `needs-info`, `resume` shows the questions and asks for the answers, which go to `owner-notes.md` below the questions the person saw, which are quoted line by line as the agent's words; intake runs again with them. Text is read up to a line that holds only a dot. Any other `resume` is the plain transition.
- **One at a time.** These decisions hold the job's `run.lock`, so none lands in the middle of that job's run (and every command that changes a job is refused while any job runs, since the integrity check would take it for the stage's doing), and a refused one leaves the notes as they were.

## Tests (slice 4.8)

- **A writer of its own.** After the approval the `test-writer` gets the issue, the person's notes, the spec and the project as it was before the change, and writes tests for every criterion and property, or says why there is nothing to test (`TESTS: NONE`, a `Reason`). It edits files and runs commands like the builder. `tests.md` names a test for each number, or `UNTESTABLE` with the reason.
- **Tests and nothing else.** The spine commits its files only when each one is a test, or a helper, fixture or snapshot of tests (`test-paths.ts`); settings, links, hidden folders and all other files are refused, with their names, once with a second try; so is a test file the project ignores.
- **Out of the builder's hands.** `tests-record.json` keeps the commit with these files alone on the base. Every commit of the builder's work takes them from that commit, also when it changed, deleted or ignored them. The builder may add tests; changing a test the project already had puts the job in the high band (`changed-test`), and so does a change to the settings of a test runner (`changed-test-settings`).
- **It is not given the build.** When the tests are written again, the spine keeps the builder's commit in the record, puts the worktree back to the tests commit (ignored files too, except installed dependencies), runs the writer there, and then lays the new files over the build. Files the writer dropped go back to the base's version; a file of the build with the same name in another letter case goes. A run cut off in between starts again from the record.
- **A dispute.** The builder may refuse tests with `DISPUTE: TESTS` as the first line of `build.md`. Its unfinished work is kept, the writer gets its words (`dispute.md`) and answers. The second dispute about the same approved spec waits for a person.
- **After a review.** When a finding of the tests lens stands, the job goes to the test writer with that review and the refuter's answers to it only, then to the builder with all findings. `open-findings` says whether the builder has code findings to answer.
- **Older projects and jobs.** A `config.json` without a row `tests` uses the row `build`. A job whose spec was approved before this slice goes on without independent tests, and property tests in its spec are no longer committed or protected: send such a spec back for a new one.

## Build (slice 4.3)

- **The spine commits.** The builder only changes files; `git commit` is denied to it. The spine commits the worktree as `XYPE factory`, unsigned, with a `chore:` message, without hooks.
- **Tests.** Since slice 4.8 a stage of its own writes them before the build (below).
- **A new spec starts over.** `build-spec` keeps the digest of the spec the branch was started for; another run of the spec writer, or another approved spec, resets the branch to the base first. The spec writer always reads the base.
- **Work that cannot be committed.** A nested repository, a link in the place of a folder or a file git cannot store fails the stage; the reason goes to the next builder as `last-problem.md`. On Windows a stray file named like a device (`nul`) is deleted first. Text is committed with LF.
- **Nothing new.** A build fails when the branch changes nothing. Tests alone are enough: an issue may ask for nothing else, and the gate says whether they pass. A repeated build that changes nothing goes on to the gate, since the earlier work may already be right (a run stopped after its commit, checks that failed for an outside reason). After findings about the code it does not: the builder must then change something.
- **An hour for the checks.** Then they are ended and count as failed. It was half an hour until this repository's own suite took 30 minutes on an 8 GB machine.
- **Escape hatches.** Added lines in code files that skip a test, run a property test fewer than 100 times, silence a checker or leave a proof out, and deleted tests, put the change in the high band and are named in `rule-band.md`. Lines are counted by hunk size, so code cannot pose as a file header.
- **Reach.** The gate also counts, from the imports of the base commit, how many files use each changed one; ten raise the band to medium, and `read-first.md` lists what a person reads first (ADR-0044, spec `measurement`).
- **Sending back a stuck build.** `request-spec-changes` also works when build, gate, review or risk needs a person: the job returns to spec with the reviews starting over; the rule band stays.
- **Everything a step starts ends with it.** Each `claude` run and gate has a process group: POSIX process groups, on Windows a job object held by a small PowerShell helper, which Windows also closes if the spine dies. The program starts only once it is in the group, and the spine goes on only once the group is gone. Without a group nothing runs, and a step whose group ended early fails.
- **One job at a time.** `run`, `watch` and every decision refuse while another job runs, checked again once they hold their own job's lock.
- **A run that was killed.** The next command that runs or changes any job first compares with the snapshot kept in `~/.xype/worktrees/<project>/<id>.step.json` and holds that job and every touched one on a difference.
- **The box.** The test writer, the builder and the checks run commands only in a closed Docker box (ADR-0058, [isolation](../isolation/spec.md)).

## Review and risk (slice 4.4)

- **Findings the spine can count.** A review lists its findings as `### F1 (blocker|major|minor): title` with a `Scenario:` line, or `None`. The verdict must follow: CHANGES needs a blocker or a major, PASS has neither. Minors are recorded and send nothing back.
- **Every criterion has a test.** The tests lens writes one line per acceptance criterion (`C1`) and property (`P1`) of the spec: the test that covers it, or `MISSING`, which needs a blocking finding. A review that leaves one out fails the stage. This checks that the reviewer looked at each one, not that the named test is good.
- **The refuter answers one by one.** `### <lens> F1: stands|refuted` with a reason for every blocker and major of the round. A missing answer or a verdict that does not follow from the answers fails the stage. The round passes only when all are refuted.
- **A refuted security finding reaches a person.** On the medium and high bands it is kept in `contested.md` for as long as this spec is built, also across tries and rounds; the risk assessor sees it, and the final band is high, so a person decides at the merge. It is written before the refuter runs, so a failed refuter cannot lose it.
- **After the last round.** Findings that stand after round two make the job need a person. `resume` then gives it another build with those findings and another review; the same commit is never simply reviewed again: a build that leaves it unchanged after a review fails. `request-spec-changes` and `cancel` are the other ways on.
- **Refused documents.** Every agent that writes only a document (all but the builder) is asked for it once more within the stage, with the reason as `last-problem.md` and its own text as `last-answer.md`, so it corrects the form and does not judge anew; a second refusal fails the stage. Marks around a verdict, a heading or a label (bold, code, brackets) do not matter; a `### ` line inside a code block or a block that never closes is refused, since it could hide a finding.
- **What reviewers see of the past.** `previous/` holds this round's documents when it is reviewed again, otherwise those of the round before. A new approved spec forgets all reviews, problems and contested findings.
- **Deep checks.** On the medium and high bands the gate also runs the base copy of `deep-checks.sh`, when the project has filled one in, after `checks.sh`, in a new box. It is the place for slow tools (static analysis, counterexample search, mutation testing); the checks get the band as `XYPE_RULE_BAND`. The pack brings no such tool itself.

## Pull request (slice 4.5)

- **Order.** The spine checks the evidence, makes one commit from the gate's commit, writes `evidence.md`, checks that the base is on the host's default branch, runs the integrity comparison, pushes the commit to `factory/<id>`, opens the pull request (or gives the open one of that branch the new text), sets the status `factory/evidence` on the commit, and writes `pull.json` (number, link, commit, target branch). The status comes last, so an open pull request is never green with an older text; the CI job waits a minute for it. After a run cut off in between, the next `run` sets the status, and the person re-runs the failed check.
- **Complete evidence.** Spec approved, build, gate, review and risk passed in that order since the last approval; the spec is the approved text; HEAD is the gate's commit; every lens of the band has a review of the last round that still passes its checks; every blocker and major is refuted; `contested.md` has every security one of them from the medium band on; `rule-band.md` and the reasons in `risk.md` exist. Otherwise the stage fails and nothing is published.
- **The body.** `Closes #<issue>`, what the person decides at this band, contested security findings, the stages with their results and times, the reasons for the band, the coverage list, what was taken without proof, the findings of the last round, and the approved spec. At most 60,000 characters; what is cut is said, with the file that has the rest.
- **Agents' text is data here too.** It stands in code blocks longer than any inside, hidden characters shown as codes, very long runs of backticks as their number; the person's home, temporary and project folders are replaced.
- **The commit.** The build's files as one commit on the base, made from the build's date, so the same build gives the same commit. Its message is the spec's title, `Refs: #<issue>` and `Factory-Job: <id>`, plus a `BREAKING CHANGE:` line for a title with `!`.
- **The title** is checked when the spec is written: a Conventional Commit header of at most 72 characters, lower case, no period at the end, and no mention, issue number, link, whole path or mark that skips checks. The project's own types and scopes are for the person to check at approval.
- **The push.** From an empty temporary repository with the project's objects, to `https://github.com/<owner>/<name>.git`, with `gh` as git's only credential helper. The commits the spine pushes are kept in `pushed`, written before the push; a branch that holds any other commit is left alone.
- **Sign-in values.** A spec that holds a value shaped like a known token or private key is asked for once more. A build that adds one, or a new environment file, fails with the reason for the next builder. The pull request stage checks the change and its own text again.
- **When the host does not answer or refuses the push** the job stays at `pr / active`: `run` tries again, `request-spec-changes` sends the work back. `run` and `watch` ask the host before the first paid stage whether it has the base commit.
- **Merging.** `merge <id>` (slice 4.6) asks with the link, the commit and the target branch, then merges as one commit through the host's API, only while the branch still ends in the commit the evidence covers. After the answer the job is locked and everything is looked at again. The host's rules (required checks, reviews) decide; a refusal leaves the job waiting. A merge that happened while its answer was lost is recorded by the next `merge` or `mark-merged`.
- **After it.** The verify stage (spec `verifier`). `mark-merged` is refused until the host says that pull request is merged into the same branch. `request-spec-changes` sends the work back, unless it is merged or the branch has commits the factory did not push; the next pull request stage replaces the branch and updates the same pull request. After `cancel` the pull request stays open for the person to close.

## Agents (pack)

`factory-pack` defines each agent: its config stage, permission mode, allowed tools and output file, and its prompt `agents/<agent>.md`, passed with `--append-system-prompt-file`. A project may add text in `.factory/agents/<agent>.md`; it is appended, never replacing the pack's text. The spine writes the joined file into the job folder. The intake and spec-writer prompts are complete (4.2) and a test keeps their templates in step with the sections the spine checks; the builder (4.3) and the reviewers, refuter and risk assessor (4.4) are complete too.

## Out of scope (later slices)

- Parallel jobs.

## Acceptance

1. With the fake runner, a fake gate and a temporary git repository, `run` takes a new job to spec approval; after `approve-spec`, `run` takes it through build, gate, review and risk to an open pull request that waits for the merge (the Phase 3 exit criterion).
2. A failed gate sends the job back to build with the log in `.xype-in/gate.log`; three in a row make it need a person.
3. Review CHANGES upheld by the refuter sends it back to build; the second round's CHANGES makes it need a person.
4. A missing, linked or malformed output fails the stage; the job is not moved otherwise.
5. A risk band below the rule band is raised to the rule band.
6. `run` refuses with `api_key`, `none` or a missing `claude`, and without a terminal; it asks before the first paid stage, and "no" changes nothing.
7. An aborted stage leaves the job active at the same stage.
8. No test starts the real `claude`; the auth adapter passes one contract with its fake.
