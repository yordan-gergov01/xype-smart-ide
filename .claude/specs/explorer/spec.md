# Spec: nightly explorer (slice 7.2)

Lets an agent look for problems at the configured address and turns those a tool reproduces into GitHub issues that a person decides on. ADR-0052 with its amendment; builds on the browser program and proxy of the spec `verifier`.

## Config

An optional block next to `verify`, whose address it uses. All fields are required:

```json
"explore": {
  "model": "claude-sonnet-5-5",
  "max_turns": 60,
  "max_budget_usd": 3,
  "max_minutes": 30,
  "max_proposals": 3
}
```

`max_minutes` is 5 to 240, `max_proposals` 1 to 10. The caps cover a whole night, not one agent run. The committed config of the project's current commit counts.

## Commands

| Command | Who | What |
|---|---|---|
| `explore` | person, interactive terminal | Shows the model, caps, address and repository and asks; explores; shows every issue in full and asks again before it creates them |
| `allow-unattended-explore` | person, interactive terminal | Only after a watched `explore` with the same settings: asks whether later nights may create issues without a question; "no" takes it back |
| `explore-unattended` | a schedule the person makes by hand | Explores and creates without questions; refuses without that permission |

The permission is a digest of the repository, the address, the caps and the agent's instructions, kept in `<xype home>/explore/<project>/`, never in the repository. Any change of these, or a missing `verify` or `explore` block, deletes it at the next command, so it does not come back with the old settings. It is read again before each issue, and an issue that could not be created or was labelled deletes it too. The integrity check of a job watches it.

All three need a Claude subscription sign-in, except `allow-unattended-explore`, which starts nothing. A night does not start while a job runs, and only one runs at a time; the lock of a night that was cut off does not stop later ones. It does not start while a job is held for something all jobs share.

## A night

1. The spine reads the earlier proposals. When that fails, nothing is explored.
2. The spine opens `/`. When no page of the address comes, nothing is paid for.
3. Up to 8 rounds. In each the `explorer` agent reads what the last visits showed and writes visits (at most 6) and findings (at most 5) as data, in the closed set of steps of browser checks. The spine makes the visits and tries the findings.
4. Each agent run gets the turns and budget that are left. The night ends when a cap is reached, the agent asks for nothing, or two answers in a row have the wrong form. At the time limit, or when something breaks later in the night, it keeps what is confirmed; the command then says why and ends with exit code 1. One page that breaks its browser does not end the night, two in a row do. A night counts as watched only when the agent gave an answer of the right form and nothing broke. Ctrl+C creates nothing.

The agent works in an empty folder outside the project and has the read-only tools of the reviewers. It gets no code, no browser and no address.

## What the agent reads of a page

Path without query, title, roles, names and texts (at most 12,000 characters), and how many script errors and server errors there were. Before anyone looks, the program empties every field of the page, since names of elements around a field are made from its value too; as a second net only the placeholder and the options stay below a field. A page that fills a field again meanwhile is not shown at all. A link shows its path without query, or that it leads elsewhere. The configured address is replaced. Hidden characters are shown as codes, and the text stands between marker lines with a random nonce. A page that holds a value shaped like a known sign-in is withheld.

## When a finding counts

A finding has `steps`, `actual` (what the page wrongly shows) and `expected` (what should be there).

- `steps` and `actual` pass in two new browsers, by the program's exit code.
- `steps` and `expected` fail exactly at `expected`, with `mismatch` or `not-found`.

Everything else is dropped, also an element of the wrong kind for the step and a role that does not exist. `actual` cannot be `gone` or `at`, which an empty page passes, nor a role without a name. A misspelled name in `expected` still counts as missing: the tool proves `actual`, and the person judges `expected`.

## Proposals

- An issue has a title `Explorer: ...` and a body with fixed text, the agent's text in code blocks, and the last line `Explorer-Finding: <16 hex>`. The command never labels it. It reads the issue again after 5 seconds: when an automation of the repository added `factory`, it closes the issue and stops. A label that comes later is not noticed.
- The fingerprint comes from the last page opened (without query), the last element something was done to, and the step `actual`, in lower case and without numbers.
- A finding whose fingerprint is in an issue the signed-in account opened, open or closed, is not proposed again. Issues of other accounts do not count, so nobody can silence a problem by copying a line. The agent also gets the known titles.
- The person's folders and the address are replaced. A title with a mention, an issue number, a link or a whole path is refused. A proposal that holds a sign-in value is dropped.
- Findings over `max_proposals` are counted on the terminal and not tried.

## Seam

`ProposalHost` with `known(signal)` and `create(draft, signal)`. `GhProposalHost` is the adapter over `gh`, `MemoryProposalHost` and `fake-gh.mjs` the fakes; both adapters pass `testing/proposal-host-contract.ts`. `BrowserExplorer.visit` extends the browser seam with a view of the page and is part of its contract.

## Limits

- A page that persuades the agent can get text of its choice shown and proposed. With `explore-unattended` nobody reads it before it is public.
- "Never delete, pay, send" is an instruction to the agent, not a barrier.
- A job can be started while a night runs; both then use the plan and the machine.
- The turns and cost of a run that was cut off are not known and not counted.
- The tool proves what the page shows. That it is wrong is the agent's judgement.
- The same problem on another page, or with another text, has another fingerprint and can be proposed again.
- The start page and what can be reached from it without a sign-in is all it sees.
- A process with the person's rights could forge the permission file, like an approval (ADR-0041).

## Acceptance

1. With the fake runner and a real browser on a local page, a planted problem is found and a finding with a wrong name is dropped.
2. A second night proposes nothing, also after the issue was closed; an issue of someone else with the same line changes nothing.
3. Without the permission, or after the address changed, `explore-unattended` spends nothing.
4. A sign-in value on a page reaches neither the agent nor an issue.
5. Turns, budget, time and the number of proposals hold for the whole night.
