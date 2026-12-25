# Check a deployed change (slice 7.1)

After you merge a job's pull request and the change is deployed, the factory checks the spec's acceptance criteria in a browser on this machine. Only the owner runs it, by hand, on their Claude plan.

## Once per project

1. Commit a `verify` block in `.factory/config.json`. Jobs created before that commit do not have it and skip the stage.

   ```json
   "verify": {
     "address": "https://test.example.com",
     "model": "claude-sonnet-5-5",
     "max_turns": 30,
     "max_budget_usd": 1.5
   }
   ```

   Use a test environment: the checks click and type there. `https` only, or `http` on this machine. No path and no sign-in in the address.

2. Microsoft Edge, Google Chrome or Chromium is installed. Windows has Edge.

Pages behind a sign-in cannot be checked. For what the verifier should know about the deployment (a path prefix, a page to start from), write `.factory/agents/verifier.md`; never a password.

## Per job

1. Merge the pull request on GitHub, then record it:

   ```powershell
   node packages/factory-spine/src/cli.ts mark-merged issue-<n>
   ```

   Without an address it prints `verify skipped` and the job is done.

2. Wait until the change is deployed at the address, then:

   ```powershell
   node packages/factory-spine/src/cli.ts run issue-<n>
   ```

3. Read `.factory/jobs/issue-<n>/verify.md`. A passed check shows only that its steps held, so look whether the steps are the right ones.

| You see | Do |
|---|---|
| `verify done` | Nothing; every criterion passed |
| `the address ... did not answer` | The job waits and nothing was paid for. Check the deployment and its certificate, then `run` again |
| `C2 failed at step 3: mismatch` | See the step in `verify.md`. Deployed too late: `resume`, then `run`; the same checks run again first. A wrong check: the same; if it fails again, the verifier corrects it. A real problem: open a new issue, then `finish-unverified` |
| `not checked` | A browser cannot show that criterion. Check it yourself, then `finish-unverified`. If a browser could show it, `resume` and `run`: the verifier looks again |
| `the browser ... did not work` | Install or update Edge or Chrome, close hanging ones, `run` again |

| Problem | Meaning |
|---|---|
| `not-found` | The element was not there, or could not be used, within 10 seconds |
| `many` | More than one element fits |
| `mismatch` | The element or path is there, but not as expected |
| `wrong-kind` | The element cannot do that, such as the value of a heading |
| `away` | The page went to another address, such as a sign-in service |
| `password` | The step would type into a password field |
| `timeout` | The check took over 60 seconds |
| `unreachable` | That page did not load, or a gateway answered for it, though the address answers |
| `browser` | The browser stopped working on that page, though it works on the first one |

## Owner's checks, once (at the end of all phases)

1. A job of a project with an address: all criteria pass and the job ends at `verify done`.
2. The same address switched off: `run` stops before the verifier starts.
3. A criterion that is broken on purpose in the deployment: the job needs you, and `verify.md` names the step.
