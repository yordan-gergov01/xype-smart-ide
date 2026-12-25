# 0053 — Spine to hub: a local outbox, sent in the background, signed in from the environment

- Status: Accepted (the owner, 2026-12-24)
- Date: 2026-12-24
- Deciders: project owner
- Brief reference: §2.2, §2.8, §5.1

## Context and problem statement

The hub shows jobs only if the spines report them (ADR-0045, ADR-0047). A spine runs on a developer's machine, often offline, and its jobs must run the same with or without a hub. To report, it needs the developer's client secret (ADR-0014) on a machine where stages run agents with a shell.

## Decision drivers

- A job never waits for the hub, fails because of it or changes because of it.
- Events survive being offline and a restart, and are safe to send again.
- Metadata only.
- The client secret and the token reach no log, no file of XYPE's and no stage.

## Considered options

1. **An outbox on disk that the running command empties in the background; credentials from environment variables.**
2. Rebuild the events from `job.json` when the hub answers.
3. A background service that owns the outbox and the sign-in.

For the secret: environment variables; a file encrypted for the Windows user (DPAPI) written by a sign-in command.

## Decision outcome

Chosen option: **1**, with **environment variables** for the secret (the owner's choice, 2026-12-24).

- **Observer.** `Spine` and `Orchestrator` tell a `JobObserver` what happened, after it is on disk: created, moved, an agent ran, a lens judged. The reporter behind it catches every error of its own.
- **Outbox.** One file per event in `<XYPE_HOME>/hub-outbox/<hash of hub and client>/`, outside every project, because the integrity check takes a new file in a job folder for tampering. The event keeps its id, so sending it twice stores it once. At most 10,000 events wait; later ones are then dropped. The hub's records are as trustworthy as the machine: a stage's shell can write to this folder, so it could report false events of this user, never change a job.
- **Sending.** One request at a time in the background of `create`, `run`, `watch` and the decisions, oldest first, at most 100 events. After a failure it rests for 30 seconds, or as long as the hub asks; a refused sign-in ends sending for that command. A command waits at most 3 seconds for the hub at its very end.
- **Refused events.** When the hub refuses a batch (413, 422), its events go one by one and only the refused one is set aside. `xype-factory hub` counts those and tries them again, for example once the hub was updated.
- **Sign-in.** `XYPE_HUB_URL`, `XYPE_HUB_CLIENT_ID`, `XYPE_HUB_CLIENT_SECRET` and, for a local hub, `XYPE_HUB_CA_FILE`. HTTPS only, on this machine too, because any program can take a free port while the hub is down; the certificate is always checked and no redirect is followed. The access token stays in memory; each command signs in for itself. The variables are removed from the environment of every program the spine starts (`claude`, the checks, the browser, git, `gh`). The Factory panel passes the IDE's own values to its terminals, so there a project's settings cannot name another address for the secret; in a terminal the person opens in the IDE they can, so the runbook says to use one outside the project.
- **Off by default.** Without the variables nothing is written or sent. Bad settings never stop a job; `xype-factory hub` says what is wrong, and sends what waits.

### Consequences

- Good: no service to install, and the hub can be away for weeks.
- Good: the spine stores no secret. (The IDE keeps one for the dashboard, ADR-0054.)
- Bad: a program with the user's rights, a stage's shell included, can try to read the variables from the spine's process, or from where the user keeps them (`setx` writes them to the registry in clear). The secret opens only this user's view of the team's metadata; `rotate-secret` ends it.
- Bad: every factory project of an environment with these variables is reported, by its repository name.
- Bad: a process that dies between the job file and the outbox loses that event. The next transition corrects the job's stage in the hub; the lost entry stays missing from its history.
- Bad: events wait until the next command that changes a job, or `xype-factory hub`.
- Bad: a new event, agent or lens in the spine is refused until the hub knows the word, and so is every event of a machine whose clock is more than 10 minutes fast. They wait aside until someone runs `xype-factory hub`.

### Confirmation

`packages/factory-spine/src/event-sink.test.ts` (one contract for the HTTPS adapter and the fake), `hub-reporter.test.ts` (offline, restart, a hub that never answers, several commands at once, a full or broken outbox), `cli-hub.test.ts` (a whole job ends the same without the hub; nothing but metadata is sent) and `server/tests/unit/backend/test_spine_events.py`, where the hub takes the events the spine recorded.

## Pros and cons of the options

### Rebuild from `job.json`

- Good: nothing more to store.
- Bad: the history has no band and no pull request number; adding them changes the job file for the hub's sake.

### A background service

- Good: sends as soon as the hub is back.
- Bad: one more program to install, update and trust with the secret.

### An encrypted file for the secret

- Good: nothing to set in each terminal; not in clear on disk.
- Bad: Windows only, more code, and a program with the user's rights can still decrypt it.

## More information

The contract: `docs/interfaces.md`, "event API" and "events". Use: `docs/runbooks/hub-events.md`.
