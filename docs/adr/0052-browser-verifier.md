# 0052 — Browser verifier: checks as data, run by the spine's own program

- Status: Accepted (the owner, 2026-12-24)
- Date: 2026-12-23
- Deciders: project owner
- Brief reference: §3.10, §5.2, §5.3, §5.5

## Context and problem statement

After a person merges and the change is deployed, the acceptance criteria of the approved spec have to be checked in a real browser with Playwright (brief §3.10). An agent has to turn criteria into browser actions, but its word must not decide, only a tool's exit code. The checks touch a running deployment from the person's machine, so what they can reach and do needs a hard limit.

## Decision drivers

- A criterion passes only by the exit code of a program the agent cannot influence.
- Only the address the project configured is reachable.
- No sign-in values in files, prompts, logs or reports.
- The stage guard and the fixed deny rules stay as they are.
- A project without an address can still finish its jobs.

## Considered options

1. **The agent writes the checks as data in a closed set of steps; a program of the spine runs them with Playwright.**
2. The agent writes Playwright test files; the spine runs them with the Playwright test runner.
3. The agent drives the browser itself through tools and reports.

## Decision outcome

Chosen option: **1**. A test file is ordinary Node code: it can open any connection, read any file, start programs and end its own process with exit code 0. Data can do none of that.

- **Checks.** `checks.json` lists, for each numbered acceptance criterion, one or more checks, or the reason why a browser cannot show it. A step is one of twelve actions and expectations. Elements are named by role, label, text, placeholder or test id, never by a selector; paths cannot name another address. Every check opens a page, ends with an expectation, and after its last page load expects something an empty page does not have.
- **The verdict.** One process per check, each with a new browser. Exit code 0 is a pass, 1 a failed step, anything else says nothing about the page. The process prints only the step's number, a fixed word for the problem and a count, never what the page holds. No screenshots, traces or page text are kept, since a page can show personal data or sign-in values.
- **One address.** All traffic of the browser goes to a proxy inside the check's process that connects to the configured origin and closes everything else. That covers redirects, frames, web sockets, service workers and the browser's own calls without listing them; routing rules in Playwright would not. Name lookups outside the proxy are off, and so is media traffic around it. The address is `https`, or `http` on this machine only, and comes from the job's base commit, so the change under test cannot move it.
- **No sign-in.** The checks never sign in, and a step that would type into a password field fails. Criteria behind a sign-in are listed as not checked. Test accounts would need a decision of their own about where their values live: ADR-0056 makes it, and adds checks before the merge.
- **The agent.** `verifier` is read-only like the reviewers: it reads the spec, the change and the worktree, and writes one file. It sees no browser and no page, so a page cannot instruct it.
- **States.** `merge.done` leads to `verify`. `verify.passed` ends the job, `verify.failed` needs a person, `verify.skipped` ends a job of a project without an address, in the history and on the terminal. A person can close merged work that is not proven (`verify.waived`, `finish-unverified`). `cancel` is refused there: "rejected" would be wrong for merged work.
- **No rewriting until it passes.** After a person resumes the job its checks are run again. Only when they still do not prove every criterion does the agent get them back to correct.
- **When it is deployed** only the person knows. `run` names the address and asks. An address that does not answer costs nothing and leaves the job where it is.
- **`playwright-core`** is a new runtime dependency of the spine, loaded only by the check's program. It drives the installed Edge, Chrome or Chromium, so nothing is downloaded and the browser is updated by its maker. Its test runner is not needed.

- **In the installed IDE** the build bundles the check's program and copies `playwright-core` unchanged, with its licence, next to the command line (ADR-0050): it is too large and too dynamic to bundle. The panel offers *Finish without proof* where *Cancel* would be refused.

### Consequences

- Good: a passed check needs no trust in the agent's honesty, and the network limit does not depend on what the page tries.
- Good: a person can read each check as a short list of steps.
- Bad: a passed check proves its steps, not that they were the right ones; the report shows them for that reason.
- Bad: what twelve steps cannot express, and what needs a sign-in, stays with the person.
- Bad: pages that need another host (a font, a script from a CDN, a sign-in service) may look or work differently; the report counts refused requests.
- Bad: the checks click and type in a real deployment. The prompt forbids destructive actions, which is no guarantee, so the address should be a test environment (brief §5.3: no agent reaches production).
- Bad: a machine without Edge, Chrome or Chromium cannot verify.

### Confirmation

`playwright-checker.test.ts` runs the shared contract against the fake and the real browser, and a page that tries images, frames, `fetch`, redirects, web sockets, beacons, forms, popups, service workers and media connections to a second address of this machine, which must get neither a connection nor a datagram. `orchestrator-verify.test.ts` takes a job from the issue to a verified merge against a local page. `browser-checks.test.ts` covers refused documents.

## Amendment: the nightly explorer (slice 7.2; accepted by the owner, 2026-12-25)

- **Rounds instead of a browser for the agent.** The `explorer` writes visits as data, the spine makes them through the same proxy, and the agent reads what the pages showed in its next run. It gets no browser tool, no MCP server and no network, so the stage guard is not opened; it only learned the names of the new commands. Considered: a browser MCP server (needs `--strict-mcp-config` lifted and lets a page steer the agent's next click directly).
- **Pages reach an agent here.** For the verifier that never happens. What a page shows is capped, with every field emptied first, between marker lines with a nonce, and withheld when it holds a known sign-in shape. A page can still talk the agent into something: into visits and clicks on the same deployment, and into a proposal with words of the page's choice, new ones every night. In a watched night a person reads that before it is public; in a night without questions only afterwards, up to the cap of proposals.
- **No code for this agent.** It works in an empty folder, so no code can end up in a public issue through it.
- **A failed check is no proof of a problem.** A wrong name fails too. A finding therefore names what the page wrongly shows and what should be there. The tool has to see the first twice and miss the second exactly at that step.
- **A person hands it to the factory.** Proposals are issues without the label `factory`. The person's account opens them, so they pass the author check of the intake (ADR-0042) as soon as someone adds the label. The issue says so, and the command never adds the label. An automation of the repository could; the command looks once, a few seconds later, and closes such an issue. That is best effort.
- **No duplicates.** A fingerprint of the page and the wrong state stands in the issue. It is compared with every issue the same account opened, closed ones too. The host is the only record, so a second machine knows the same.
- **Consent.** `explore` asks before it spends and before it publishes. Nights without questions need a watched night and a permission of their own, kept outside the repository and bound to the repository, address, caps and instructions. A setting in the committed config was considered and refused: a merged pull request could have given the permission.

## Pros and cons of the options

### Checks as data

- Good: closed, readable, cannot run code.
- Bad: less expressive than a test file.

### Playwright test files

- Good: everything Playwright can do; the project could keep the files.
- Bad: agent-written code decides its own exit code and reaches the whole network with the person's rights.

### The agent drives the browser

- Good: it adapts to what it sees.
- Bad: the result is a claim, page text reaches the agent as possible instructions, and the stage guard would have to open up.

## More information

ADR-0041 (runner and stage guard), ADR-0042 (spine), ADR-0044 (evidence). Spec: `.claude/specs/verifier/spec.md`.
