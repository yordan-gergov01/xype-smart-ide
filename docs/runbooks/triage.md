# Triage: sort what was reported

The triage reads new reports and puts them into one list: what each is about, whether it looks real, whether it repeats another, which parts of the project it touches, and whether it is about security. It changes nothing anywhere. Decision: [ADR-0069](../adr/0069-triage.md).

## Before

- The project is [set up](new-project.md) and its settings are committed.
- You are signed in to Claude. Each look uses your plan; you see the caps first.

## Sort

1. In the Factory view, *Reports*, click **Sort New Reports** (or run `triage`).
2. Read how many reports wait and the caps, and click **Sort**.
3. Open a report in the list. What needs you stands under *For you*.

It reads open GitHub issues and Jira tickets without the label `factory`, for Jira once you are [signed in](jira.md). To add what somebody told you, copy the text and click **Add a Report from the Clipboard** (or run `report`).

The judgement is an agent's: look at the original before you act on it. To let the factory work on a report, give it the label `factory` as usual.

## The list

| Mark | Meaning |
|---|---|
| `security` | The agent or words of the report say so. Do not discuss it in public, and look first |
| `needs you` | The agent could not tell, and asks |
| `looks real`, `not clear`, `looks wrong` | What the agent found in the code |
| `repeats …` | The same as that report or job |
| `out of date` | It, or what it repeats, was changed after the agent read it, or it could not be read. Sort again |
| `not read by the agent` | It holds a sign-in value, or the agent gave no answer about it. Read it yourself |
| `not sorted yet` | You added it and no triage has run since |

A report leaves the list when it is closed, gets the label or becomes a job. One you added goes with *Delete Report* (`drop-report note-…`).

## Limits

The block `triage` in `.factory/config.json` sets `model`, `max_turns`, `max_budget_usd` and `max_reports`. Without it: 60 turns, $2, 15 reports a look.

## When it does not work

| You see | Do |
|---|---|
| `github: not looked at` or `jira: not looked at` | The reason stands behind it; the other reports are sorted all the same |
| `not given to the agent, since it holds …` | A sign-in value stands in the report. Open it yourself; the value must be revoked |
| `the text holds …: take it out first` | A report you add must not hold a sign-in value |
| `used up its limits before it answered` | Sort again: the next look takes fewer at once. If it happens often, raise the limits |
| `no answer of the right form` | Sort again: the next look takes fewer at once. If it happens often, choose another model |
| `another command is at the reports` | Wait until it has ended |
