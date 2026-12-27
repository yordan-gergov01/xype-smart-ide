# Explore the test deployment (slice 7.2)

`explore` lets an agent look for problems at the address of the config's `verify` block and proposes those a tool reproduced as GitHub issues. Only the owner runs it or makes a schedule for it, on their Claude plan.

## Once per project

1. The `verify` block is there ([runbook](verify.md)). Use a test environment without real data: what its pages show goes to Claude, and parts of it can stand in public issues.
2. Commit an `explore` block in `.factory/config.json`:

   ```json
   "explore": {
     "model": "claude-sonnet-5-6",
     "max_turns": 60,
     "max_budget_usd": 3,
     "max_minutes": 30,
     "max_proposals": 3
   }
   ```

   The caps cover the whole night. What the explorer should know (pages to start from, parts to leave alone) goes in `.factory/agents/explorer.md`; never a password.

3. `gh auth status` exits with 0. Issues are opened as that account.

## A night you watch

```powershell
node packages/factory-spine/src/cli.ts explore
```

It shows the plan and asks. At the end it shows each issue in full and asks again. Read them: the tool proved what the page shows, not that it is wrong.

## Nights without questions

1. Watch at least one night with the same settings.
2. Allow it:

   ```powershell
   node packages/factory-spine/src/cli.ts allow-unattended-explore
   ```

   Answer `n` at any time to take it back. A change of the repository, the address, the caps, the model or the agent's instructions takes it back by itself; so does another model you choose for the explorer or for all steps.

3. Make the schedule by hand. In Task Scheduler create a task that runs only while you are signed in, with:

   | Field | Value |
   |---|---|
   | Program | the full path of `node.exe` (`(Get-Command node).Source`) |
   | Arguments | `packages\factory-spine\src\cli.ts explore-unattended` |
   | Start in | the project's folder |

   Pick an hour when no job runs; a night does not start while one does. The path of `cli.ts` is relative to this repository; for another project give its full path and add `--root <project>`.

   Task Scheduler shows only the exit code: 0 for a normal night, 1 when something was refused or broke. Run `explore` by hand to see why.

## In the morning

| Issue | Do |
|---|---|
| A real problem | Read the whole text, edit it if needed (keep the last line, `Explorer-Finding: ...`, or the problem is proposed again), then add the label `factory`, or fix it by hand |
| No problem, or not worth it | Close it. It is not proposed again |

The label hands the text to the factory's agents, and it was written by an agent that read web pages. Never let an automation add it.

| You see | Do |
|---|---|
| `not allowed with these settings` | Watch a night, then `allow-unattended-explore` |
| `changed xype/explore-unattended` | A stage or a trial of the checks touched the permission. Delete `~/.xype/explore/<project>/unattended` (in `XYPE_HOME` if you set it) first, and only then the file that holds the job or the trial |
| `the address did not show its start page` | Check the deployment; nothing was paid for unless rounds are listed above |
| `the explorer runs already` | Another night still runs |
| `got the label factory by itself and was closed` | Find the workflow or bot that adds it. The permission for nights without questions is gone; give it again after that |
| `the night ended early` | What was confirmed before is shown as usual; the line says what broke |
| `a proposal was dropped` | A page showed something shaped like a sign-in value; look at the deployment |

## Owner's checks, once (at the end of all phases)

1. A watched night on the test deployment, with a problem planted on purpose: one proposal, readable, without the label.
2. A second night: no second proposal for it, also after you closed the first.
3. Allow unattended nights, let the schedule run once, then take the permission back.
