# 0058 — Agents run commands only in a closed Docker box

- Status: Proposed (the owner chose Docker, 2026-12-28; accepted with the merge)
- Date: 2026-12-28
- Deciders: project owner
- Brief reference: §2.9, §4.4, §5.3

## Context and problem statement

Until now the test writer, the builder and the gate ran commands with the person's own rights (ADR-0041, amendment of slice 4.3). The stage guard matched known dangerous commands, which is a tripwire: a test an agent wrote can read any file of the person, use saved sign-ins and send both anywhere. Since slice 4.8 an agent that reads the issue's text runs commands too. The owner requires a sandbox and only commands that are safe to run, not every command.

A list of commands alone is no isolation: `npm test` runs whatever the agent wrote.

## Decision drivers

- What an agent wrote or chose never runs with the person's rights, and no path leads around that.
- The person's Claude sign-in is neither copied nor near agent-written code (§4.1).
- One setup that works on Windows Home now and on macOS later; no second system to keep.
- Any project: the languages and tools differ.

## Considered options

1. **`claude` stays on the machine without a shell; a small server of the spine runs listed commands in a Docker container.**
2. All of `claude` in the container.
3. Claude Code's own command sandbox. It exists for macOS, Linux and WSL2, not for native Windows.
4. A hook that rewrites each shell command into `docker exec`.
5. A restricted Windows user or an AppContainer.

## Decision outcome

Chosen option: **1**. Specification: [isolation](../../.claude/specs/isolation/spec.md).

- **No shell for any agent.** `claude` is started with the five file tools by name (`--tools`); `Bash`, `PowerShell` and `Monitor` are on the pack's fixed deny list; the stage guard's hook now allows a list of tools and refuses all others. The runner reads which tools the session really has from its first message and stops it when there is any other, or the box is missing. `--restricted` leaves out the person's own settings: their hooks would run on this machine over files an agent wrote. A project whose git config names filters is refused for the same reason.
- **One tool instead.** The box server (`box/server.ts`) offers `run` with the names of the project's commands. An agent adds words only where a command takes them, and they are passed as arguments, never read by a shell. The list is the interface; the box is the protection.
- **One box per agent run and per gate run.** Without a network, without anything of the machine mounted, without rights, on a read-only system. The spine makes it before the agent starts and removes it afterwards; the server only gets its name.
- **The project goes in as git objects,** the base commit and the current one. Changes come back as a list and blobs that the server checks file by file with the stage guard's rules. No git on this machine ever reads a repository, an index or a pack from the box.
- **The network is for `install.sh`** and commands marked for it: a proxy in a container of its own that connects only to the hosts in the project's `box.json`, on port 443 and with that one name, readable, inside the connection. Setup writes the registries of the project's own languages there. The box has no other route, also for a program that ignores the proxy.
- **The gate uses the same box,** made from the commit alone, so the clean checkout on the machine is gone.
- **Fail closed.** Without Docker no stage that runs commands starts, and so no new job; a job whose pull request is open can still be merged, verified and closed. There is no setting to run without the box.
- **The project describes its box** in `.factory/box.Dockerfile`, `install.sh` and `box.json`, read from the base commit. `setup` proposes them.

Not chosen: 2 puts the sign-in next to agent-written code and needs a network in the box. 4 fails open when the hook does not run, and Claude Code's `Monitor` ignores rewritten commands. 3 would need WSL2 with a second sign-in, which the owner had turned down for its setup; 5 leaves files that all users can read, needs administrator rights and would be written again for macOS.

### Consequences

- Good: short of an escape from the container, what an agent runs reaches no file, sign-in or address of the person.
- Good: the checks run on Linux as in CI. This repository's own checks take a fraction of the time they take on Windows.
- Bad: Docker has to be installed and running. Docker Desktop is free for personal use, education, open source and companies with fewer than 250 people and less than 10 million US dollars in revenue; others need a subscription.
- Bad: checks that need Docker, a database server or Windows cannot run in the box.
- Bad: each box installs the libraries anew. That is time and traffic, and in exchange no job can leave something for the next.

### What remains

- A container shares the kernel of Docker's virtual machine. Docker is a strong wall, not a perfect one: on Linux it is the person's own kernel, and on Windows and macOS Docker Desktop's machine can usually reach the person's folders to share them, so an escape could too, the Claude sign-in included.
- `claude` and its file tools run on the machine, held to the worktree by the stage guard.
- **The project's code can leave through a registry.** While the network is there, install scripts run, those of the libraries and those of the project, which an agent can edit. A registry takes uploads from anyone with an account of their own, and Go's module proxy asks any host whose name it is given. A steered agent could send the project's code out this way; it has nothing else to send. A project that cannot accept that leaves `hosts` empty and puts its libraries into the image.
- A box may fill Docker's disk; there is no limit on it.
- That Claude Code honours `--tools`, leaves the person's settings and hooks out under `--restricted`, starts the server under `--strict-mcp-config`, and names both in its first message comes from its documentation. The owner's check shows it ([runbook](../runbooks/stage-guard-check.md)); if the tools are not as expected, the runner refuses the session.

### Confirmation

`npm run test:box -w packages/factory-spine` tries with a real Docker to reach the network, the machine's files, other processes and the worktree's protected files, and that nothing of a box is left. CI runs it in the job `box`. Everything else is tested with a fake.

## More information

ADR-0041 (runner), ADR-0043 (standards pack), ADR-0044 (gate). Replaces the amendment "the builder runs without a sandbox" of ADR-0041.
