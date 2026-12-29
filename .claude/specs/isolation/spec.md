# Isolation (slice 4.10)

Agents and the gate run commands only in a closed box. ADR-0058. Nothing runs on the person's machine any more that an agent wrote or chose, except the file edits the stage guard checks.

## What runs where

| Where | What |
| --- | --- |
| The person's machine | `claude` with its file tools (`Read`, `Grep`, `Glob`, `Edit`, `Write`), confined to the worktree by the stage guard; the spine; the box server (the spine's own program) |
| The box, no network | Every command of the test writer and the builder; `checks.sh` and `deep-checks.sh`; the trial of setup |
| The box, package registries only | `install.sh`, and commands marked `network` |

## The project's files

All in `.factory/`, committed by a person, read from the job's base commit. A project without them gets no job: "run setup".

| File | What |
| --- | --- |
| `box.Dockerfile` | The image: the languages and tools the project needs, with `sh` and `git`. Built from this text alone, so no project file reaches the build |
| `install.sh` | Installs the project's libraries. Runs once in each new box, with the registries as the only network |
| `box.json` | `commands`: name to `{ "run", "dir"?, "args"?, "network"?, "about"? }`; `hosts`: the only hosts `install.sh` and commands with `network` may reach |
| `checks.sh`, `deep-checks.sh` | As before, but they no longer install |

`run` is a shell line of the project. An agent chooses a name and, when `args` is true, words that are passed as separate arguments and never read by a shell.

Always there, on the box's copy: `list`, `show`, `search` (installed libraries are only there), `remove`, `move`, `install`.

## The box

One container per agent run and per gate run:

- no network; `--cap-drop ALL`, `no-new-privileges`, read-only system, Docker's seccomp profile, limits on memory and processes;
- nothing of the machine is mounted: no folder, no Docker socket, no variable;
- the project comes in as git objects, with the base commit and the current one and no other history, remote or config;
- commands run as user 1000, the box's own process as 1001, so after each command everything it left running is ended;
- it is removed when the step ends, on a stop and on a time limit; what a killed spine left goes with the next run, and each box ends by itself after 6 hours.

For `install.sh` the box joins a network of its own with one other container, a small proxy that lets HTTPS through only to the hosts in `box.json`, and only when the name inside the connection is the same. It leaves that network before anything else runs.

## Files between the worktree and the box

Before a command the worktree goes in, after it what changed comes back, both as git trees, so ignored files stay where they are.

What comes back is not trusted. The box server takes only regular files, each path checked by the stage guard's rules for a write (inside the worktree, no `.git`, `.factory`, Claude Code settings, `.mcp.json`, `.env`), no name Windows reads differently, no two names that differ only in case, no more than 2000 files or 20 MB at once. A refused file is named to the agent and nothing of that command is taken; only a file that another program holds open can stop the writing halfway, and the agent is told.

## Fail closed

- No Docker, or it does not run Linux containers: the job does not start, and the message says what to do. There is no way to run without the box.
- `Bash`, `PowerShell` and `Monitor` are off three times: not among the tools `claude` is started with, on the fixed deny list, and refused by the hook.
- The box server cannot start: the agent has no way to run a command.

## Acceptance

1. From inside a box: no address answers, also not the machine's own; no file of the machine is visible; no process of a command survives it.
2. During `install.sh` a host of `box.json` answers and any other address or name does not.
3. A command that writes a link, a `.git/config`, `.factory/checks.sh` or a path outside changes nothing in the worktree.
4. An agent cannot run a command that is not listed; an argument with shell characters stays one argument.
5. A stopped, timed-out or crashed run leaves no box behind after the next one started.
6. Without Docker `run` of a stage that runs commands and setup's trial end before anything is paid for.
7. The gate passes and fails by the exit code of `checks.sh` as before.

## Limits

- A container shares the kernel of Docker's virtual machine. On Linux it is the person's own kernel; on Windows and macOS that machine can usually reach the person's folders. An escape from the container is therefore not covered (ADR-0058).
- `claude` itself is outside: it needs Anthropic. Its file tools are held by the stage guard.
- Install scripts of libraries, and `package.json` scripts an agent can edit, run while the registries can be reached, so the project's code could leave through one (ADR-0058).
- A box can fill Docker's disk.
- A project that installs from a private registry with a sign-in does not work.
- Checks that need Docker, a database server or a deployed address cannot run in the box.
