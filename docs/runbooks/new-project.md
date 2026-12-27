# Use the factory in a new project (slice 3.7)

For any project whose repository is on github.com. It knows the usual tools of Node.js, Python, Go, Rust, .NET, Java, PHP and Ruby; for anything else you type the commands.

## Once per machine

Install Claude Code, GitHub CLI (`gh auth login`) and Git, and the tools your project itself needs. Sign in to Claude on the home page or in *Factory* > *Setup*; if you already use Claude Code on this computer, it says that you are signed in.

## Once per project

1. Open the project's top folder in XYPE IDE, then *Factory* > *Set Up Factory*. Or in a terminal: `xype-factory setup`.
2. Read the commands it found. `y` uses them; `n` lets you type your own, one per line, ended by a line with only a dot.
3. Let it create the label `factory` and try the checks. The trial runs your project's own code on a clean copy; it costs nothing.
4. Commit `.factory/` and `.gitignore` and push them to the default branch.
5. Run it again. It ends with `Ready.`

| It says | Do |
|---|---|
| `The checks fail before any change` | Fix the project, or edit `.factory/checks.sh`. The log above names the command |
| `... not found` in the log | Install that tool, or start the IDE again if you just did |
| `the project's origin is not a github.com repository` | Not supported yet |
| `Not checked: ...` | That part has no check it knows. Answer `n` and type the commands for the whole project |
| `the trial of the checks changed ...` | The project's own code changed something outside the copy. Look at it. Undo it, or keep it when the project's own install always does it (some install git hooks). Then delete the file it names. For `xype/models` delete `models/<project>.json` in `~/.xype` (or `XYPE_HOME`) and choose your models again |
| `current commit is on GitHub` is to do | Push, or go to the default branch |
| the note on merging | Turn on *Allow squash merging*, or merge on GitHub and use `mark-merged` |

## What the agents know about your project

Before anything else, every agent reads the project's own documentation: README, `CLAUDE.md`, `AGENTS.md`, contributing and editor rules, then what matters for the issue from `docs/`, architecture decisions, the project's AI agents and skills, and the README nearest the code. The factory finds them by itself in the committed files (`.md`, `.mdx`, `.mdc`, `.rst`, `.adoc`, `.org`, and `.txt` in `docs/`). Keep them true: a wrong README misleads every agent. Put what only the factory needs into `.factory/agents/<agent>.md`.

## Then

Open an issue, give it the label `factory`, and choose *New Job from Issue*. Optional: other models for the steps (*Setup* > *Models*, only for you), risk rules in `.factory/risk.json`, slower checks in `deep-checks.sh`, notes for an agent in `.factory/agents/<agent>.md`, and a deployed address to test in a browser (slice 7.1).

## Owner's check, once (at the end of all phases)

One real project other than this one: setup to `Ready.`, then one small issue to a pull request.
