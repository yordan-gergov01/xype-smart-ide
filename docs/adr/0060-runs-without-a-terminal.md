# 0060 — Runs without a terminal: a program of its own behind the panel

- Status: Proposed
- Date: 2026-12-29
- Deciders: project owner
- Brief reference: §2.1, §1.3
- Changes: ADR-0050 (runs in a terminal)
- Changed by: ADR-0062 (more commands, typed answers)

## Context and problem statement

`run`, `check-preview` and `watch` opened a terminal, which shows raw lines and is hard to follow; the job's page only said that something runs there. When a run was cut off, the person had to find and delete a lock file by hand. The owner asked for runs that need no terminal.

## Considered options

1. **The panel starts the factory's command line as a program of its own and talks to it over Node's channel between processes.**
2. The orchestrator runs inside the IDE's extension host.
3. The terminal stays, hidden, and the page reads its output.

## Decision outcome

Chosen option: **1**. Spec: [no-terminal](../../.claude/specs/no-terminal/spec.md).

- **The same command, the same checks.** `--panel` only changes who is asked: lines and questions go over the channel, and the IDE shows a question as a dialog with everything said before it. There is no option that skips a question. The word is refused without a channel, and for every command but `run`, `watch` and `check-preview`. Like the check for a terminal it catches mistakes; a program with the person's rights can open a channel too. Agents have no way to start one (ADR-0058).
- **It ends with the IDE, but after its clean-up.** The program is started detached, since Windows ends every other child together with its parent. A closed channel counts as "no" to an open question and as Ctrl+C for the run: `claude` and the box end, the project is compared, the lock is given back.
- **A killed run ends its agent too.** Every step starts through the launcher. On Windows the job object ends with its helper; elsewhere the launcher leads the step's process group and kills it when the spine is gone.
- **What happens now** is in `activity.jsonl` in the job's folder: the spine's own lines, and the tools an agent uses with the file or the command's name. No contents, search patterns or words of a command. The names of files are the agent's choice: they are shown as data, and a line that looks like it holds a sign-in value is withheld. Nothing is decided from it, and it never leaves the machine.
- **A lock says who holds it** and since when. One whose program is gone, or that was written when the computer had been running for longer than it has now, is abandoned; one from WSL, a container or another computer cannot be judged and stays; `recover` removes exactly that lock and compares the step that was cut off. A program that may still run never loses its job's lock. The explorer's lock is the exception: after five hours, longer than any night, it is taken over, since nobody is there at night to look; a night that lost it creates no issue.

Not chosen: 2 blocks the IDE, and a crash of any extension would end the run without its clean-up. 3 keeps the part people get lost in.

### Consequences

- Good: a job is followed, stopped and recovered on its page.
- Good: no terminal setting of a project takes part in a run any more.
- Bad: reloading the window stops a run. The job stays where it was, but the step in progress is paid again.
- Bad: a run started in a terminal or another window can only be stopped there.
- Bad: another program that got the process id of a cut-off run makes its lock look held until that program ends, at the latest with a restart of the computer.
- Bad: a container that was made anew, or a computer with another name, looks like another system: the lock stays, and `recover` names the file to delete.
- `setup` and Claude's own sign-in still used a terminal; ADR-0062 changes that.

### Confirmation

`panel-channel.test.ts`, `held-lock.test.ts`, `cli-recover.test.ts`, `activity.test.ts` and `process-group.test.ts` in the spine; `panel-run.test.ts` and `bundle.test.ts` in the panel, the latter with the shipped command line.
