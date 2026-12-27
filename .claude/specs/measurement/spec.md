# Measurement (Phase 9)

How well the factory works, in numbers a person can trace back to jobs, and what to change next. ADRs: 0042 (job records), 0044 (gate, reviews, evidence), 0045 (metadata-only hub).

## Slices

| Slice | What                                                                                                               | State                                     |
| ----- | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------------- |
| 9.1   | `xype-factory scores`: counts from the jobs on this machine                                                        | this spec, below                          |
| 9.2 | Stronger checks for this repository: mutation testing, counterexample search, static analysis, TypeScript coverage | done, ADR-0055 |
| 9.3   | Retro: proposals from the scores, as GitHub issues without the `factory` label, each confirmed by a person         | open; uses the proposal code of slice 7.2 |
| 9.4 | Comparison with plain prompting on the same issues | procedure and record done, below; the runs are the owner's |
| 9.5 | The reach of a change: what depends on it, as a part of the risk band | planned after 9.3, below; needs an amendment to ADR-0044 the owner accepts |

The Dafny pilot (`docs/plan.md`, follow-ups) needs its own ADR and the owner's decision.

## Scores (9.1)

`xype-factory scores` reads every job of the project and prints counts. It starts no agent, costs nothing, asks nothing, writes no file and sends nothing to the hub. It works in a script and while a job runs.

| Number                                                      | Counted from                                                             | Of which jobs                |
| ----------------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------------- |
| Spec approved as first written | the first event at `spec-approval` is `spec.approved` | those a person decided on; a cancel there is a no |
| Checks passed the first time | the first event at `gate` is `gate.passed` | those the gate ended for; a stage that broke down is a no |
| Review passed in its first round | the first event at `review` is `review.passed` | those the review ended for; a stage that broke down is a no |
| Merged with no other help                                   | no `resume` and no `spec.changes-requested`                              | merged ones (`merge.done`)   |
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
- A run that broke off without a result (a crash, Ctrl+C) leaves no line in `runs.jsonl`, so it is in neither the runs nor the costs; the output says so. A run whose document the spine refused is not a failed run.
- When the host refuses a pull request for good, the job waits without the status `needs-human`; that is not counted as a stop.
- The scores say how the factory's own steps went, not whether merged code was right. Defects found after the merge count once `verify` (7.1) records them.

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

## The reach of a change (9.5, planned)

The rule band looks at the paths a change touches and at escape hatches, not at how much depends on the changed files. In the spine, `errors.ts`, `fields.ts` and `fs-paths.ts` are used, directly or through others, by 75, 52 and 50 of its 91 files, and all three are in the low band (counted from the imports on 2026-12-25, type imports included, tests and test helpers left out). The risk assessor may raise such a change, but by its own judgement and after the reviews have run at the lower band.

- **Measured by code** with the rule band, before the gate's checks and the reviews, since both depend on the band: the files and modules that depend on the changed ones, and whether a public interface changed.
- **Only raises the band.** A small reach never lowers what the path rules say: one line in the sign-in reaches few files and is still high.
- **Unknown is said.** Calls over HTTP, a database, configuration or a language without an analysis do not show in imports; the result is then "unknown", never "small".
- **What a person reads first.** The pull request and the panel name the changed files with the widest reach or a rule of their own, and why, as the place to start; on the medium and high bands the person still reads the diff. The risk assessor already writes such a list (`Look at first`), but it does not reach the pull request today.
- **Who merges does not change.** A person merges every pull request; the reach is one input for auto-merge of low-risk work in Phase 10.

Open: what "unknown" does to the band (proposed: it is shown and leaves the band as it is); the thresholds, set from real jobs; which languages come first (proposed: TypeScript and Python); whether a tool or our own reading of imports does the analysis.
