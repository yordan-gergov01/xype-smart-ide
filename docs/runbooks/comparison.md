# Compare the factory with plain prompting (slice 9.4)

Does the factory give better work than Claude Code asked directly, and at what price? The same issues are done both ways from the same commit, and tests that neither side saw decide. Only the owner runs it, by hand: both sides use your Claude plan. Do [the first real run](first-real-run.md) before this.

## What is compared

| | Factory | Plain |
|---|---|---|
| Input | the issue's title and body | the same text, once |
| Start | the start commit | the same commit |
| Model | `stages.build` in `.factory/config.json`, plus the other stages' models | the model of `stages.build` |
| Your part | answers to its questions, spec approval | answers to its questions |
| Result | the pull request's commit when it first opens | what is there when it first says it is done |

The factory uses more agents and more money by design. That is part of what is measured, so cost and your time stand next to the result.

## 1. Fix everything before the first run

Write it down first; whatever is chosen after seeing a result is chosen by the result.

1. **Issues.** Real ones you want done anyway. List them all before you start and do not swap one later. Each says what must be true afterwards and names what a test can call (a command, a function, an address). Leave out changes to `.factory/` or `.github/workflows/`.
2. **Hidden tests.** For each issue, two to six tests of what the issue asks, and one of something near it that must keep working. Write them yourself, or let a separate Claude Code session in a throwaway clone write them from the issue and the code, then read them. They test only what the issue says, never a name or a message it does not mention.
3. **Try them on the current commit.** Those for new behaviour must fail there and the one for old behaviour must pass. A test that already passes measures nothing.
4. **Keep them out of reach**: in a folder outside the project and every clone, never committed or pushed until the last issue is done. Do not mention them to either side.
5. **Order.** Toss a coin per issue for which side goes first, because you learn from the first one.
6. **How many.** Five issues show how it feels, not which side is better; see [section 5](#5-read-it). Plan 20 to 30 before you believe a difference.

## 2. Run one issue both ways

One side after the other, never at the same time: the factory watches your Claude Code settings and git, and would hold its job if the plain session changed one of them. Do not pull, commit or merge in the project between the two.

**The start commit.** On an up-to-date default branch with a clean tree, note it in the record. If it moved since you tried the hidden tests, try them again.

```powershell
git rev-parse HEAD
```

**Your answers** are the same for both sides. Answer only from what the issue says; you have read the tests, so anything more can give them away. When it says nothing about a question, reply "decide yourself". Keep a list per issue: the same question gets the same answer on the other side.

**Factory.** `create <n>` and `run issue-<n>` as in the first real run, until the pull request is open. `.factory/jobs/issue-<n>/base/sha` must be the start commit. Approve the spec, or cancel the job when you would not; do not send it back, because plain gets no correction either. Do not merge yet.

**Plain.** In a clone of its own, one branch and no remote, so it does not come across the factory's pull request and cannot push by accident:

```powershell
git clone --single-branch <repository URL> <folder>\plain-<n>
```

```powershell
git -C <folder>\plain-<n> switch -c plain/issue-<n> <start commit>
```

```powershell
git -C <folder>\plain-<n> remote remove origin
```

Install the project's packages there, then in that folder:

```powershell
claude --model <the model of stages.build> --permission-mode acceptEdits --strict-mcp-config --disallowedTools "Bash(gh *)" "PowerShell(gh *)" WebFetch WebSearch
```

The factory's builder has no web and no connectors either. Paste the issue's title and body and nothing else. When it says it is done, note the estimated cost of the session from `/usage`, leave the session and commit what is there. No "please also fix": the first result counts, as it does for the factory.

**When a side does not finish** (the factory needs a person for more than answers, you would not approve its spec, a limit is reached, plain gives up), that is its result: not right. Do not rescue it before it is scored.

## 3. Score both the same way

In Git Bash, with forward slashes in the folder (`D:/compare`). The project's code runs with your rights, as in the gate. Make one clone for scoring and bring in the plain result; the factory's is on GitHub:

```bash
git clone <repository URL> <folder>/score-<n>
cd <folder>/score-<n>
git fetch ../plain-<n> plain/issue-<n>:plain/issue-<n>
```

Then for each side, with `<commit>` the first line of `.factory/jobs/issue-<n>/pushed` for the factory and `plain/issue-<n>` for plain:

```bash
git checkout --detach <commit>
git checkout <start commit> -- .factory
sh .factory/install.sh
CI=true XYPE_BASE_SHA=<start commit> sh .factory/checks.sh
```

The second line takes the project's checks as they were, so a side cannot be judged by checks it changed. `deep-checks.sh` is not part of the score.

1. Note whether the checks pass.
2. Copy the hidden tests in and run them. Note passed of all.
3. Read the change as if you would merge it. Count what you would insist on fixing. You know which side wrote it, so this number is weaker than the tests.

Before the other side, empty the clone, or delete it and clone again: `git reset --hard` and `git clean -fdx`.

**Right the first time** means all hidden tests and the checks pass. This is the one number that decides; the others explain it.

**When a hidden test looks wrong**, judge it from the issue alone, whichever side failed it. If the issue does not ask for what the test wants, leave the test out for both sides, and give the result with and without it.

## 4. The record

One table for the whole comparison, one line per side. Copy it to a file of your own; publish it only for a public project.

| Issue | Start commit | First | Side | Finished | Hidden tests | Checks | Right first time | Must fix | Your minutes | Est. cost | Lines changed | Notes |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 101 | `abc1234` | plain | factory | yes | 5 of 5 | pass | yes | 0 | 12 | $6.10 | 84 | example |
| 101 | `abc1234` | plain | plain | yes | 4 of 5 | pass | no | 2 | 5 | $1.40 | 61 | example |

- **Your minutes**: time you spent reading, answering and approving. Leave out waiting and permission prompts.
- **Est. cost**: for the factory the cost of the job in the Factory panel, for plain `/usage`. Both are Claude Code's estimate, not a bill. A factory run that broke off without a result is not in its cost; write such a run in the notes.
- Above the table write the date, the Claude Code version, the models, and how many issues were planned.

## 5. Read it

Count the issues in four groups:

| | Plain right | Plain not right |
|---|---|---|
| **Factory right** | both | only the factory |
| **Factory not right** | only plain | neither |

Only "only the factory" and "only plain" say which side is better. How often such a split, or a clearer one, comes up when both sides are equally good:

| Split | By chance |
|---|---|
| 5 to 0 | 1 in 16 |
| 6 to 0 | 1 in 32 |
| 7 to 2 | 1 in 6 |
| 8 to 1 | 1 in 26 |

- A split that chance gives more often than 1 in 20 is "no difference found". The smallest that pass are 6 to 0, 8 to 1, 10 to 2, 12 to 3 and 13 to 4. No difference found is not proof that there is none.
- Give the numbers, not one percentage: "only the factory 8, only plain 1, both 11, neither 4".
- Then the price: total cost and your minutes per side, over all issues, finished or not.
- An issue that was planned and not run is listed as not run.
- It holds for these issues, this project, these models and one run each. The same prompt can end differently the next time.

What to do with it: many "only plain" or "neither" show where the factory needs a change; compare with `xype-factory scores` to see which stage. A factory that is right as often as plain but dearer is a reason to simplify it.

## After each issue

Once both sides are scored, and before the next issue starts:

- **Take the factory's**: `merge issue-<n>`.
- **Take plain's**: in its clone `git remote add origin <repository URL>`, push `plain/issue-<n>` and open a pull request; then drop the factory's as below.
- **Take neither, or drop the factory's**: `cancel issue-<n>`, close its pull request and delete the branch `factory/issue-<n>` on GitHub and in the project. Cancelling does neither by itself.

Then delete the clones. After the last issue, add the hidden tests to the project in a change of their own.
