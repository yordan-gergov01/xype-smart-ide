# 0055 — Deep checks of this repository: mutation testing, counterexamples, static analysis

- Status: Accepted (the owner, 2026-12-25)
- Date: 2026-12-25
- Deciders: project owner
- Brief reference: §3.4, §7.7

## Context and problem statement

Agents write most of the code here and most of its tests. A green suite says that the tests pass, not that they would fail if the code were wrong. The plan asks for mutation testing, a search for counterexamples and static analysis, and for the coverage of the TypeScript packages, which nothing measured (rule 06 asks for 85%).

## Decision drivers

- A check passes by a tool's exit code, never by an agent's claim (ADR-0044).
- Pull requests stay fast; the machine that runs jobs has 8 GB of memory and Windows.
- No code leaves the machine or the runner, and no tool needs an account.
- Each tool is a development dependency with its own reason (rule 02).

## Considered options

1. **Each tool where it is cheap: coverage in CI, the rest weekly on Linux, and mutation testing of changed rules in a job's deep checks.**
2. Everything on every pull request.
3. Everything in `deep-checks.sh` only.

## Decision outcome

Chosen option: **1**.

| Tool | On what | Where | Fails when |
|---|---|---|---|
| `@vitest/coverage-v8` | `factory-spine`, `factory-pack` | `ci`, with the whole suite | below 85% (lines, statements, functions, branches) |
| StrykerJS | the spine's decisions without processes or files: job transitions, risk rules and globs, escape hatches, review documents | `deep-checks`, weekly; `deep-checks.sh` for the rules a medium or high band job changed, or whose tests it changed | the score is below `thresholds.break` in `stryker.config.json` |
| mutmut | the hub's rules: `common_lib/factory.py`, `runs.py` | `deep-checks`, weekly | the score is below the minimum in the workflow |
| CrossHair | contracts in `server/tests/contracts/` | `deep-checks`, weekly | a counterexample is found; finding none is not a proof |
| semgrep | all shipped code and workflows, with semgrep's public TypeScript, Python and security rules | `deep-checks`, weekly, in its pinned container | any finding without a `nosemgrep` and its reason |

- **Coverage leaves out what it cannot see.** Three files of the spine are programs that run only as child processes (`launch.ts`, `browser/check.ts`, `browser/steps.ts`). Their tests start them as the spine does, but the counter does not see inside, so counting them as untested would say nothing.
- **Only decision code is mutated.** Each mutant runs the tests again, so modules whose tests start git or processes would take hours. A new rule module joins the list with its fast tests.
- **The minimum sits a little below the weakest measured module**, because a job's gate scores only the modules it changed. It may rise, never fall to make a run pass. Some mutants change nothing a caller can see, such as the words of an error, so 100% is not the aim.
- **semgrep is not a dependency.** It runs from its container, because its package brings over sixty others and its Windows version took over a minute for nine files. Its rules are fetched on each run: new rules reach us without a commit, and a run can fail without one, which is why it blocks no pull request. Metrics are off and nobody is signed in.
- **The Python tools live in `requirements/deep.txt`**, hashed and scanned like the others, so ordinary work does not install them.

### Consequences

- Good: the first run found real gaps: no test held the size limits of the risk rules, the stages a spec may be sent back from, or most forms of an escape hatch. With the tests added here the weakest module notices 76% of the mistakes (review documents), the job transitions 96% and the hub's rules 94%.
- Good: a planted mistake in the hub's rule for pull request numbers was found by CrossHair in seconds.
- Bad: a weekly run reports a gap up to a week after its merge.
- Bad: StrykerJS adds about two hundred development packages to the lockfile; none is shipped. Two of them, minimatch and qs, had known vulnerabilities, so `overrides` in `package.json` gives Stryker the fixed versions; remove it once a Stryker release asks for fixed versions itself.

### Confirmation

The workflow itself, `tools/mutation_score.py` with its test, and a repo check that `deep-checks.sh` and `stryker.config.json` name the same modules.

## Links

ADR-0008 (TypeScript tooling), ADR-0012 (guards), ADR-0044 (gate and deep checks), `.claude/specs/measurement/spec.md`.
