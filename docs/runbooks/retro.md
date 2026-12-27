# Look back at the factory's own jobs (slice 9.3)

`retro` lets an agent read what went wrong in the project's last jobs and proposes changes to `.factory/` as GitHub issues. Only the owner runs it, on their Claude plan; once a week, or after about ten jobs, is enough.

## Once per project

1. Commit a `retro` block in `.factory/config.json`:

   ```json
   "retro": {
     "model": "claude-opus-5-6",
     "max_turns": 40,
     "max_budget_usd": 2,
     "max_proposals": 3
   }
   ```

   `max_proposals` is 1 to 10. What the retro should know about the project goes in `.factory/agents/retro.md`.

2. `gh auth status` exits with 0. Issues are opened as that account.

## A retro

```powershell
node packages/factory-spine/src/cli.ts retro
```

1. It counts the trouble of the newest 20 jobs. When no kind of it shows in two jobs or more, it says so and ends; nothing is paid for.
2. It shows the counts, the model, the limits and what goes to Claude, and asks.
3. It shows each proposal in full and asks before it creates that issue. Read it as something public: the agent was told not to copy from your files, but only you can see whether it did.

## What to do with an issue

| Issue | Do |
|---|---|
| A good idea | Change the file below `.factory/` by hand, commit it, close the issue |
| No good idea | Close it |
| It checks less so that a number looks better | Close it |

The label `factory` does not help here: no agent may write in `.factory/`. The same signal and file are not proposed again while the last line, `Retro-Proposal: ...`, stands in an issue of yours. Take that line out to hear about them again.

| You see | Do |
|---|---|
| `Nothing to learn yet` | Normal for a young or a healthy project, unless a line above it says that jobs were left out |
| `Left out, held by the integrity check` | Look at the held jobs first (`list`, `show <id>`); their records may be forged and are not counted |
| `not created as it should be: ...` | Look at the project's issues. After a network error there may be none; when an automation added the label `factory`, the issue exists and was closed, and its signal and file count as proposed. Find what adds the label and take the last line out of that issue |
| `dropped: ... does not show the signal` | The agent named a job that did not have that trouble; nothing to do |
| `the retro used up its limits before it answered` | Raise `max_turns` or `max_budget_usd` in the block |
| `retro needs the block "retro"` | Commit the block above; an uncommitted one does not count |

## Owner's check, once (at the end of all phases)

After the first real jobs: one retro, with proposals you find sensible or none, no text from your files in them, and no second proposal for a closed one.
