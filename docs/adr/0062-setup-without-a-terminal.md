# 0062 — Setup and sign-ins without a terminal: typed answers over the channel

- Status: Proposed
- Date: 2026-12-30
- Deciders: project owner
- Brief reference: §2.1
- Changes: ADR-0060 (commands behind the panel), ADR-0056 (where the test account is typed)

## Context and problem statement

Jobs run without a terminal since ADR-0060. Getting there still needed one: `setup` asks for commands, the test account for a name and a password, and the sign-ins to Claude and GitHub belong to other programs.

## Considered options

1. **The same commands behind the panel, whose channel also carries typed answers; the sign-ins run without a terminal and show themselves in the browser.**
2. The extension does the steps itself, with the IDE's own GitHub sign-in.
3. Forms on a page of their own.

## Decision outcome

Chosen option: **1**. Spec: [no-terminal, 1c](../../.claude/specs/no-terminal/spec.md).

- **Typed answers.** A question says whether it wants a yes, a line, a hidden line or several lines. A closed box is a stop. An answer goes over Node's private channel to the program that asked; neither side writes it anywhere.
- **The password of a test account** is typed into the IDE's password box. Everything the command says about it is read before that. The IDE and its other extensions run as the person, like every program ADR-0056 already names, so the same rule holds: only an account made for tests.
- **Claude's sign-in** stays Anthropic's own program and page (ADR-0041). Its output is not read at all, since it holds the address of the sign-in.
- **GitHub's sign-in** stays `gh`'s. Only its short code is read, which is useless without the person's yes on GitHub's page; it goes to the clipboard. The IDE opens one fixed page, never an address a program names.
- **Long texts.** What a dialog could cut off, such as the drafts of issues, opens in the editor, and the question stands beside it: nobody agrees to a text they could not read.
- **What is missing** is what the command line's setup already finds; the view only adds a click to each point.

Not chosen: 2 would hand XYPE a token of the person, which it never has today, and would do the checks of setup twice. 3 is a second way to answer the same questions.

### Consequences

- Good: no ordinary step needs a terminal.
- Good: no setting of a project reaches any program of the factory, since tasks and their terminal settings are gone.
- Bad: when Claude's sign-in cannot open a browser, the person has to go to a terminal after all.
- Bad: whether Claude's sign-in works without a terminal was not tried, since only the owner signs in for real (slice 2.6). Until then the terminal is the way out.
- Bad: the form of `gh`'s message with the code is not promised. When it changes, no code shows, and `gh auth login` in a terminal still works.

### Confirmation

`panel-channel.test.ts`, `gh-login.test.ts` and `cli-sign-in.test.ts` in the spine; `panel-run.test.ts`, `claude-account.test.ts` and `bundle.test.ts` in the panel, the last with a whole setup in dialogs and the shipped command line.
