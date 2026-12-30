# Measurement (Phase 9)

How well the factory works, in numbers a person can trace back to jobs, and what to change next. ADRs: 0042 (job records), 0044 (gate, reviews, evidence), 0045 (metadata-only hub).

## Slices

| Slice | What                                                                                                               | State                                     |
| ----- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| 9.1   | `xype-factory scores`: counts from the jobs on this machine                                                        | this spec, below                          |
| 9.2 | Stronger checks for this repository: mutation testing, counterexample search, static analysis, TypeScript coverage | done, ADR-0055 |
| 9.3   | Retro: proposals from the scores, as GitHub issues without the `factory` label, each confirmed by a person         | done, ADR-0057, below |
| 9.4 | Comparison with plain prompting on the same issues | procedure and record done, below; the runs are the owner's |
| 9.5 | The reach of a change: what depends on it, as a part of the risk band | done, amendment to ADR-0044, below |

The Dafny pilot (`docs/plan.md`, follow-ups) needs its own ADR and the owner's decision.

## Scores (9.1)

`xype-factory scores` reads every job of the project and prints counts. It starts no agent, costs nothing, asks nothing, writes no file and sends nothing to the hub. It works in a script and while a job runs.

| Number                                                      | Counted from                                                             | Of which jobs                |
| ----------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------- |
| Spec approved as first written | the first event at `spec-approval` is `spec.approved` | those a person decided on; a cancel there is a no |
| Checks passed the first time | the first event at `gate` is `gate.passed` | those the gate ended for; a stage that broke down is a no |
| Review passed in its first round | the first event at `review` is `review.passed` | those the review ended for; a stage that broke down is a no |
| Merged with no other help                                   | no `resume`, `spec.changes-requested`, `limit.raised` or `checks.again`  | merged ones (`merge.done`)   |
| Stops that needed a person                                  | history entries with the status `needs-human`                            | all                          |
| Median cost of a merged job; spent on stopped jobs          | `runs.jsonl`                                                             | merged; refused or cancelled |
| Per agent: runs, failed, hit a limit, median turns, cost    | `runs.jsonl`                                                             | all                          |
| Per reviewer: reviews, blockers and majors, refuted, minors | the review files, read with the checks of the review stage               | all                          |

### Rules

- **Counts only.** A share is always shown with its numbers, and "no data yet" when nothing got that far. There is no total score, no weight and no threshold: they would hide which jobs a number stands for and invite tuning for it.
- **Reviews are what is left.** A repeated round and a new spec empty the review files before them, so the reviewers' table says it covers only reviews still on disk. The first-round share comes from the history and is complete.
- **A held job is left out** and counted: its record may be forged (integrity check).
- **Bad input costs one number.** A review that breaks its form, or whose findings nobody answered, leaves its round out and is counted. A run line of another shape, or one still being written, is skipped. A job with a link or an oversized file in its folder is left out and counted. A broken `job.json` stops the command, as it does `list`.
- **Names are checked.** Agent names from `runs.jsonl` are printed only when they are plain lowercase words, so a file cannot send commands to the terminal.
- **Not the dashboard.** Spending per day and cycle times are the hub's (`docs/adr/0046-dashboard.md`); the scores need files the hub must never have.

### Limits

- Only the jobs on this machine, all of them, without a period.
- A run that broke off without a result (a crash, Ctrl+C) leaves a line without a result in `runs.jsonl`, which counts only for the job's limits (ADR-0061), so it is in neither the runs nor the costs; the output says so. A run whose document the spine refused is not a failed run.
- When the host refuses a pull request for good, the job waits without the status `needs-human`; that is not counted as a stop.
- The scores say how the factory's own steps went, not whether merged code was right. Defects found after the merge count once `verify` (7.1) records them.

## Retro (9.3)

`xype-factory retro` proposes changes to the project's `.factory/` from its newest 20 jobs. ADR-0057; [runbook](../../../docs/runbooks/retro.md).

| Signal | A job shows it when | Nearest score |
| --- | --- | --- |
| `spec-sent-back` | its first event at `spec-approval` is `spec.changes-requested` | Spec approved as first written |
| `checks-failed` | its first event at `gate` is `gate.failed` | Checks passed the first time |
| `tests-disputed` | the builder refused its tests (`build.disputed`) | none |
| `review-sent-back` | its first event at `review` is `review.changes` or `review.tests-weak` | Review passed in its first round |
| `findings-refuted` | the refuter rejected a blocker or a major | Per reviewer: refuted |
| `limit-reached` | an agent run hit its turns or its budget | Per agent: hit a limit |
| `needed-person` | it stopped with `needs-human` | Stops that needed a person |
| `verify-failed` | after the merge not every criterion was proven in the browser, also when one could not be checked there | none |

A stage that broke down or a cancelled job counts as a miss in the scores, but no failed check or critical review here (at most `needed-person` or `limit-reached`): the issue would otherwise claim more than the record says.

1. The spine finds the signals that at least two jobs show. Without one it ends before any question or sign-in check.
2. It shows them with the limits of the `retro` block and asks. It reads the earlier proposals; when that fails nothing is run.
3. The agent works in an empty folder outside the project with the read-only tools of the reviewers. A document of the wrong form gets one more try within the same limits; a run that hits a limit ends the retro.
4. The spine drops a proposal that names fewer than two jobs or one without the signal, a pair of signal and file that was proposed before, and what is over `max_proposals`; it prints why.
5. The person sees each issue in full and decides on each by itself. One that cannot be created does not end the others; the command then exits with 1.

### Limits

- That the named jobs share the cause the agent describes is its judgement, not checked.
- Reviews of a repeated round or before a new spec are gone, as for the scores; of failed checks only the last log is kept (`gate-failed.log`, also for jobs that passed later). Jobs run before this slice have none.
- A job file can try to steer the agent; it can then propose something of the file's choice, which a person reads.
- A "no" at the question is not remembered. A created issue silences its signal and file until its last line is taken out.
- Changes to the pack are not proposed.

### Acceptance

1. With one job in trouble nothing is asked and nothing runs.
2. A proposal that names a job without the signal is dropped, whatever the agent says.
3. Nothing is created without a yes for that issue, and an earlier pair is not proposed again.
4. No issue or spec file, and no value shaped like a sign-in in a job file or a setting, reaches the agent as an input. The project's own notes for the retro (`agents/retro.md`) are part of its instructions, as for every agent.

## Comparison with plain prompting (9.4)

The procedure and the record are [docs/runbooks/comparison.md](../../../docs/runbooks/comparison.md). No code: the costs are already in the job folder and in `/usage`, the owner notes the rest, and a table of some twenty issues is counted by hand.

- **Paired.** Each issue is done both ways from the same commit, with the same text and the same model for building; a coin decides which side goes first.
- **Hidden tests decide.** They are written from the issue before any run, tried on the start commit, and kept where neither side can read them. Right the first time means that all of them and the project's checks pass.
- **First result counts** on both sides: no spec is sent back and plain gets no second prompt. A side that does not finish is not right. Questions get the same answers on both sides, only from the issue.
- **Read as counts** of issues only one side got right, with cost and the owner's minutes next to them. Five issues cannot show which side is better.

### Limits

- The person who runs it knows which side wrote what; only the tests and the checks are blind to it.
- One run per issue and side; the same prompt can end differently.
- Plain means one prompt without corrections, which is less than a patient person would get out of it.

## The reach of a change (9.5)

The path rules look at the paths a change touches, not at how much depends on the changed files. The gate now counts that, from the imports of the job's base commit, before the checks and the reviews, since both depend on the band.

| Step | What |
| --- | --- |
| Read | One `git grep` finds the import lines of JavaScript, TypeScript, Vue, Svelte and Python files, another the `package.json`, `tsconfig*.json` and `jsconfig.json` files |
| Follow | Relative names, `imports` and `exports` of `package.json`, `paths` and `baseUrl`, the project's own packages, Python modules with and without dots. A package from outside is not followed |
| Count | Per changed file: the files that import it themselves, and all that use it through others too. Not counted: tests, fakes and fixtures, and imports of types only |
| Raise | From 10 direct users on the rule band is at least medium; never high, and nothing is lowered |
| Say | `rule-band.md` holds the highest count and how many changed files are unknown, without paths. `read-first.md` lists at most 10 files with a rule of their own or with users, the highest band first, then the most used, with the reason and whether an offered line (`export`, a public `def` or `class`) was changed or taken out |

`read-first.md` stands in the pull request, in the panel and among the risk assessor's inputs. It never goes to the hub.

### Unknown

- Settings, SQL, styles and code in another language: "who uses these files does not show in imports". Prose, pictures, tests and new code files count as used by nobody.
- An import of shipped code that nobody can follow (no such file, a name put together while the code runs or written on the next line): the counts are then "at least".
- When git cannot read the base's code (more than 16 MB of import lines, a minute without an answer), nothing is counted, the text says so and the job goes on.
- Unknown never changes the band.

### Limits

- Use over HTTP, a database, a queue, settings or plugins is not seen. The risk assessor may raise the band for it.
- `from package import (` with the names on later lines counts as use of every module of that package.
- A file that others get through an index file that exports it again has that index file as its only direct user. The count with those through others shows the rest, but does not raise the band.
- A settings file over 256 KB is not read.
- An import line longer than 2,000 characters is left out; it is packed code.
- Imports inside the script part of Vue and Svelte files are read, but such a file itself counts as unknown when it changes.
- A change to an offer that spans several lines is noticed only when the first line changes.
- The threshold of 10 comes from this repository (14 of 272 code files have as many users). It is looked at again once real jobs show how often it raises a band for nothing.

### Acceptance

1. A change to a file ten others import gets the security reviewer and the deep checks, also when the build takes those imports out.
2. A small reach never lowers what the path rules say.
3. The pull request names the file and why, and says that a file it does not name is not safe for that reason.
4. A language without an analysis is called unknown, never small.
