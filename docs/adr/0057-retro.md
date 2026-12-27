# 0057 — The retro: changes to the factory proposed from its own jobs

- Status: Accepted (the owner, 2026-12-27)
- Date: 2026-12-27
- Deciders: project owner
- Brief reference: §1.3, §1.5, §3.11, §5.1, §5.2

## Context and problem statement

The scores (slice 9.1) say how often the factory's own steps fail, not why or what to change. The answer stands in the job folders: logs of failed checks, reviews, the person's notes. Somebody has to read them side by side. An agent can, but what it proposes changes how every later job is built and checked, and it can stand in a public issue.

## Decision drivers

- Every change to the factory is a person's (§1.3, §1.5).
- A claim of an agent counts only as far as code can check it (ADR-0044).
- Job files hold code, notes and logs; the repository, and so its issues, may be public.
- One odd job is no reason to change a setting.

## Considered options

1. **Code counts the trouble, an agent reads the jobs that had it, code checks that the jobs it names really had it, and a person decides on each proposal.**
2. Fixed rules with thresholds ("more than 30% of the first builds fail: raise the turns").
3. The agent opens a pull request that changes `.factory/`.

## Decision outcome

Chosen option: **1**, as the command `retro`.

- **Signals by code.** Seven kinds of trouble, told from the same records as the scores. A signal counts from two jobs on, among the newest twenty. Without one nothing is asked and nothing is paid for.
- **What the agent reads.** The committed `.factory/` settings, the scores, and for the jobs with a signal their history, runs, reviews, the last failed log, the person's notes and the report of the browser checks. Never the files of the issue, the spec or the diff; reviews and notes can quote them, so words of a stranger can reach this agent second-hand. Texts from job files stand between marker lines with a nonce; every text is cut at 8,000 characters, and withheld when it holds a value shaped like a sign-in. A job held by the integrity check is left out.
- **What it may answer.** At most ten proposals as data: a signal, at least two jobs, one file of the closed list below `.factory/`, a problem and a change. The spine drops a proposal whose jobs do not all show the signal.
- **What becomes public.** The spine's counts and job names, in words the record proves, and the agent's words in code blocks. The prompt forbids copying from the files; code can only shorten the texts, replace the person's folders and the deployment's address, and stop known sign-in shapes. The person reads the whole issue before it exists.
- **A person, every time.** One question before anything is spent and one for each issue. There is no mode without questions, unlike the explorer's nights.
- **By hand, not by a job.** The stage guard keeps agents out of `.factory/`, so a proposal cannot be handed to the factory. The person edits the file and commits it like any other change to the factory.
- **No repeats.** The mark at the end of the issue comes from the signal and the file. That pair is not proposed again while an issue of the same account carries it, open or closed.
- **The failed log stays.** `gate.log` holds the last run, which mostly passed. A failed one is now also kept as `gate-failed.log`.

### Consequences

- Good: each proposal can be traced to jobs a person can open.
- Good: a project without repeated trouble pays nothing.
- Bad: that the named jobs show the signal is checked; that they share the cause the agent describes is its judgement.
- Bad: once a pair is settled, another idea for the same signal and file is silenced too, until the person takes the last line out of the old issue.
- Bad: a "no" at the question leaves no trace, so the same idea can come back at the next retro.
- Bad: improvements to the standards pack itself are not proposed: they belong to another repository than most projects' issues.

### Confirmation

`packages/factory-spine/src/retro.test.ts` covers the documents, the dropped proposals, the inputs, the questions and the config; the shared contract of `ProposalHost` covers the marks of both kinds. No run with a real `claude` yet.

## Pros and cons of the options

### Fixed rules

- Good: free, and the same every time.
- Bad: they can only turn a known knob; the usual cause is a fact about the project that nobody told an agent.
- Bad: a threshold invites tuning for the number.

### A pull request from the agent

- Good: one click for the person.
- Bad: an agent would write the checks and rules that later judge agents, and the stage guard would need a hole for it.

## Links

ADR-0042 (jobs), ADR-0044 (gate and risk), ADR-0052 (proposals), `.claude/specs/measurement/spec.md`, `docs/runbooks/retro.md`.
