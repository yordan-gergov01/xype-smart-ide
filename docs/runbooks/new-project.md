# Use the factory in a new project (slice 3.7)

For any project whose repository is on github.com. It knows the usual tools of Node.js, Python, Go, Rust, .NET, Java, PHP and Ruby; for anything else you type the commands.

## Once per machine

Install Claude Code, [GitHub CLI](https://cli.github.com), Git and [Docker Desktop](https://docs.docker.com/desktop/), and start Docker. Agents run your project's commands only in a closed Docker box, so nothing works without it. The tools of your project come with the box. For work in a company, look at Docker Desktop's licence: it is free only below 250 people and 10 million US dollars in revenue. Sign in to Claude on the home page or in *Factory* > *Setup*; if you already use Claude Code on this computer, it says that you are signed in. The factory asks for GitHub's sign-in when it is missing: it shows a short code, which you paste on GitHub's page.

## Once per project

1. Open the project's top folder in XYPE Factory, then *Factory* > *Set Up Factory*. Or in a terminal: `xype-factory setup`.
2. Read the commands it found. *Yes* uses them; *Cancel* lets you type your own, one per box, until you leave one empty, and then what installs the libraries. For a project it does not know it also asks for a Docker image with the tools.
3. Let it create the label `factory` and try the checks. The trial runs them on a copy in the box; the first time takes minutes, and it costs nothing.
4. Commit `.factory/` and `.gitignore` and push them to the default branch.
5. *Factory* > *Setup* lists what is still missing; a click on a point does it or says how. Run setup again until it says that the project is ready.

| It says | Do |
|---|---|
| `The checks fail before any change` | Fix the project, or edit `.factory/checks.sh`. The log above names the command |
| `... not found` in the log | The box has no such tool: add it in `.factory/box.Dockerfile`, for example `RUN apt-get update && apt-get install -y jq` |
| `Docker does not run` | Start Docker Desktop and wait until it says that it is running |
| A check cannot reach the internet | That is on purpose. What installs libraries belongs in `.factory/install.sh`, which reaches only the hosts named under `hosts` in `box.json`; add one there when it is needed |
| `the project does not say yet how its closed box is made` | The project was set up before there was a box: run setup again and commit what it writes. Take the lines that install out of `checks.sh` |
| `the project's origin is not a github.com repository` | Not supported yet |
| `Not checked: ...` | That part has no check it knows. Refuse the commands it found and type the commands for the whole project |
| `the trial of the checks changed ...` | The project's own code changed something outside the copy. Look at it. Undo it, or keep it when the project's own install always does it (some install git hooks). Then delete the file it names. For `xype/models` delete `models/<project>.json` in `~/.xype` (or `XYPE_HOME`) and choose your models again |
| `current commit is on GitHub` is to do | Push, or go to the default branch |
| the note on merging | Turn on *Allow squash merging*, or merge on GitHub and use `mark-merged` |

## What the agents know about your project

Before anything else, every agent reads the project's own documentation: README, `CLAUDE.md`, `AGENTS.md`, contributing and editor rules, then what matters for the issue from `docs/`, architecture decisions, the project's AI agents and skills, and the README nearest the code. The factory finds them by itself in the committed files (`.md`, `.mdx`, `.mdc`, `.rst`, `.adoc`, `.org`, and `.txt` in `docs/`). Keep them true: a wrong README misleads every agent. Put what only the factory needs into `.factory/agents/<agent>.md`.

## Then

Open an issue, give it the label `factory`, and choose *New Job from Issue*. Optional: other models for the steps (*Setup* > *Models*, only for you), risk rules in `.factory/risk.json`, slower checks in `deep-checks.sh`, more commands for the agents in `.factory/box.json`, notes for an agent in `.factory/agents/<agent>.md`, and a deployed address to test in a browser (slice 7.1).

## Owner's check, once (at the end of all phases)

One real project other than this one: setup to `Ready.`, then one small issue to a pull request.
