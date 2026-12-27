# 0050 — Factory panel: the spine's own commands behind the IDE's dialogs

- Status: Accepted (the owner, 2026-12-24)
- Date: 2026-12-23
- Deciders: project owner
- Brief reference: §1.3, §2.1, §2.8, §8.2

## Context and problem statement

A person must follow jobs, approve specs and merge from the IDE (plan, slice 4.6). The spine's protections for those decisions (no job runs, nothing was tampered with, the pull request is the one the evidence covers) live in its command line, which asks at a terminal. The installed IDE has no checkout of this repository and may run on a machine without Node.js.

## Decision drivers

- One set of rules for a decision, wherever it is taken.
- The person approves exactly the text they read.
- No way for an agent to take a decision, and no switch that skips a question.
- Text from issues and agents never becomes markup, a link or a command.
- Works on a clean machine and without the hub.

## Considered options

1. **The extension runs the spine's commands in its own process for decisions, with the IDE's dialogs for the questions, and in a terminal for everything that uses the Claude plan.**
2. The extension calls the spine's functions and repeats the checks.
3. The extension starts the command line with a "yes" option.

## Decision outcome

Chosen option: **1**.

- **Decisions.** Approve, answer, send back, resume, merge, record a merge, cancel and create call `runCli` with the IDE's modal dialogs in the place of the terminal's questions. Every check of the command line holds; there is no second copy and no option that skips a question. The extension is a composition root beside the command line's entry: both build the real adapters with `realWiring`. What the command says before its question stands in the dialog.
- **What was read is what is approved.** The extension keeps the text the page showed. The command prints the text it is about to act on; if they differ, nothing is asked. The spine compares once more and binds the approval to the text's digest.
- **A touched record decides nothing.** After a cut-off step the first command compares what was there before. From this slice on every decision but `cancel`, and `finish-unverified` for merged work, is refused while the job, or something all jobs share, is held.
- **Runs.** `run`, `watch` and `login` start in a terminal the person sees, without a shell. They show models, caps and the place of publication and ask there.
- **The page is not trusted.** It loads nothing, runs only its own script, and can name one action from a fixed list plus the person's words. Agents' and issues' text is shown line by line as text with hidden characters as codes; Markdown is not rendered. Only links to github.com are opened.
- **Merge.** The code host seam has `merge(number, head)`: one commit, refused by the host if the branch no longer ends in that commit. GitHub's own rules still decide whether the checks have passed: a project without required checks lets a red pull request in, so `ci-ok` or its equivalent must be required there. The job is locked and looked at again after the question.
- **Code changes** open in the IDE's diff editor from git objects, not from the worktree.
- **Shipping.** The build bundles the command line and the files it names by path into `dist/xype-factory/`; the installer adds a `node.exe` with its licence. Without it (development) the extension takes Node.js 24.2 or newer from `PATH`. The integrity check watches the shipped command line, pack, extension and Node.js, since the install folder belongs to the user. The IDE's own executable is never used: the stage guard and the step's process group start it again.
- **Views.** The board is the IDE's own tree and the page uses the theme's colours, so keyboard, screen reader and high contrast work. The dashboard (ADR-0046) stays the view across projects.

### Consequences

- Good: a new check in the command line protects the panel too.
- Good: the panel needs no hub and no installed Node.js.
- Bad: the installer grows by the size of a `node.exe`; its security updates come only with a new installer.
- Bad: another extension in the same IDE has the person's rights and could write job files; that is true of every extension and is not something the panel can prevent.
- Bad: one project per window: the first folder of a workspace.

### Confirmation

`clients/xype-ai/src/factory/decisions.test.ts` checks the decisions against the real spine, merging against a fake code host. `src/extension/bundle.test.ts` builds the extension into a folder outside the repository, activates it and runs the shipped command line and stage guard. The installer's smoke run starts the shipped command line with the shipped Node.js.

## Amendment: the Setup view (2026-12-27)

The panel used the sign-in of the `claude` on the computer without saying so, and its sign-in command needed an open project. The owner, already signed in through Claude Code, could not tell why nothing asked them to.

- A second view, **Setup**, always shows the Claude sign-in, the project's settings and the model of each step. A click on a row does the next useful thing. The home page shows the sign-in too, and the empty Jobs view offers it as a button.
- The sign-in is asked from `claude auth status`, only whether there is one and of which kind, and kept in memory. The panel never shows or keeps an email address, and never reads a credential (ADR-0041).
- Signing in needs no project, so it runs in a terminal of its own instead of a task.
- It says that another account changes Claude Code on the whole computer before it starts.

## Pros and cons of the options

### Calling the functions and repeating the checks

- Bad: two copies of the rules that decide what may be merged.

### A "yes" option

- Bad: whatever can start a command could then approve.
