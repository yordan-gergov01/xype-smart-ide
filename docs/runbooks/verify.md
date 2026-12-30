# Check a deployed change (slices 7.1 and 7.3)

The factory checks the spec's acceptance criteria in a browser on this machine: after the merge, once the change is deployed, and before it when the project deploys its pull requests. Only the owner runs it, by hand, on their Claude plan.

## Once per project

1. Commit a `verify` block in `.factory/config.json`. Jobs created before that commit do not have it and skip the stage.

   ```json
   "verify": {
     "address": "https://test.example.com",
     "model": "claude-sonnet-5-6",
     "max_turns": 30,
     "max_budget_usd": 1.5
   }
   ```

   Use a test environment: the checks click and type there. `https` only, or `http` on this machine. No path and no sign-in in the address.

2. Microsoft Edge, Google Chrome or Chromium is installed. Windows has Edge.

3. For checks before the merge, add where a pull request is deployed. `{number}` stands for its number; leave it out for one staging address:

   ```json
   "preview": { "address": "https://pr-{number}.example.com", "version": "/version.txt" }
   ```

   The page `version` shows the full id of the deployed commit, 40 characters and nothing else. In a GitHub Actions workflow for pull requests that is `${{ github.event.pull_request.head.sha }}`, **not** `github.sha`, which is a merge commit; check out that commit too.

4. For pages behind a sign-in, describe the page as you see it:

   ```json
   "sign_in": { "path": "/login", "user": "Email", "password": "Password", "button": "Sign in", "done": "Log out" }
   ```

   `user` and `password` are the labels of the fields, `button` the button's text, `done` a text that is there only once you are signed in. Commit it, then click *Test account* in *Factory* > *Setup* and type the account there (or run `save-test-account` in a terminal of your own).

   Make an account for tests, with a password used nowhere else and no real data. It is kept in the Windows Credential Manager. Any program you run can read it there, the project's own code included, and the deployment gets it. *Delete Test Account* in the command palette deletes it. A sign-in through another site, a second factor or a CAPTCHA does not work.

For what the verifier should know about the deployment (a path prefix, a page to start from), write `.factory/agents/verifier.md`; never a password.

## Before the merge

When the job waits for its merge and the pull request is deployed:

```powershell
node packages/factory-spine/src/cli.ts check-preview issue-<n>
```

In the IDE: *Check before merge* on the job's page. It asks first, since the verifier writes the checks on your Claude plan; the same checks are used again after the merge. Then read `.factory/jobs/issue-<n>/preview.md`. The job does not move, and the merge stays your decision: `merge` says above its question what came out, and the commit on GitHub gets the status `factory/preview`. Do not make that status a required check.

| You see | Do |
|---|---|
| `N of N criteria passed on this commit` | Read the steps in `preview.md`, then decide |
| `the rest is NOT proven` | See which step failed. A real problem: `request-spec-changes`. A wrong check or a slow deployment: `check-preview` again; the verifier corrects checks that fail again |
| `does not show commit ...` | The deployment is older, or its page shows the merge commit or more than the id |
| `is no longer open at commit ...` | Someone pushed, closed or merged the pull request meanwhile |
| `only for the earlier commit ...` | The pull request has a new commit; check again |
| `no test account is saved ...` | `save-test-account`, also after a change of the addresses or of `sign_in`; it covers open jobs too, which keep the settings they started with |
| `the test account could not sign in` | Sign in there yourself. Compare the labels in `sign_in` letter by letter, or save the account again |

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
| `password` | The step would type into a password field, or could learn what one holds (such as a row named by its content, on a page with a password field in a table) |
| `sign-in` | The test account could not sign in for this check |
| `timeout` | The check took over 60 seconds |
| `unreachable` | That page did not load, or a gateway answered for it, though the address answers |
| `browser` | The browser stopped working on that page, though it works on the first one |

## Owner's checks, once (at the end of all phases)

1. A job of a project with an address: all criteria pass and the job ends at `verify done`.
2. The same address switched off: `run` stops before the verifier starts.
3. A criterion that is broken on purpose in the deployment: the job needs you, and `verify.md` names the step.
4. A pull request of a project with a preview: `check-preview` passes, `merge` says so, and a new push makes the result one of an earlier commit.
5. A page behind a sign-in, with a test account saved on this machine; then `forget-test-account`, and the entry is gone from the Credential Manager.
