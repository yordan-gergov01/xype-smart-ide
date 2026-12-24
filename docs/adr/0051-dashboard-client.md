# 0051 — Dashboard client: a hub seam per host, tokens in memory, events as signals

- Status: Accepted (the owner, 2026-12-24)
- Date: 2026-12-23
- Deciders: project owner
- Brief reference: §1.4, §2.6

## Context and problem statement

ADR-0046 chose one React app for the browser and the IDE. ADR-0014 fixes the hub's tokens and ADR-0047 its reads and its live stream. Still open: where the app touches its host, where a browser keeps the tokens, how live events become what is on screen, and how much code comes from outside.

## Decision drivers

- The same build in a browser tab and in an IDE webview, which has another origin.
- A stolen or copied token must not outlive the tab; a refresh token used twice ends the session (ADR-0014).
- What is on screen matches the hub, whatever events were missed.
- Few dependencies.

## Considered options

1. **A `Hub` interface that each host implements; tokens in memory; an event only says what to read again.**
2. The app always calls the hub over HTTP, and the IDE lets the webview through.
3. As 1, but the app applies each event's job to its own copy of the board.

For the tokens: memory, `sessionStorage`, or an `HttpOnly` cookie set by the hub.

## Decision outcome

Chosen option: **1**, with tokens in **memory**.

- **Host seam.** `Host` gives the app a `Hub` (session, reads, `follow`) and the theme. The browser host uses `HttpHub` on the page's own origin; the hub allows no other origin. The IDE's host (slice 5.4) brings its own `Hub`, for example over messages to the extension, and must pass the same contract suite. `main.tsx` is the composition root.
- **Session.** Tokens live in one object inside `HttpHub` and never reach the views, storage or an address. A reload means signing in again. Renewals never overlap and are not bound to the request that needed them. When a renewal's answer is lost, the same refresh token is tried again: usually the request never left, and otherwise the hub ends the session, as if the token had been stolen, and the person signs in again.
- **Live updates.** One stream per tab, opened from "now". `ready` and each event mark the affected views as changed; a view reads again, at most every 2 s (board) or 10 s (reports), and only while it is on screen. The first read after `ready` covers whatever happened while no stream was open, so the client keeps no position. A read the hub could not answer is tried again by itself.
- **Edge checks.** Every answer is read field by field into the app's own types; anything unexpected refuses the answer. A link is accepted only when it is the https github.com address of the job's own repository and number.
- **Page.** The build carries a content security policy that allows its own origin only; there are no inline scripts or styles, and theme tokens are set through the DOM.
- **Dependencies.** React and React DOM at runtime. No router, state, validation or chart library: three views, one read each, and charts of plain bars. No React plugin for Vite either; it only adds hot reload.

### Consequences

- Good: a missed, repeated or late event cannot leave the board wrong.
- Good: the IDE's host needs no change in the views.
- Bad: an event costs a read instead of using the job it carries; at the hub's scale of a few dashboards that is cheap.
- Bad: each reload asks for the client secret; a password manager fills it in.
- Bad: signing out forgets the tokens but does not revoke them, because the hub has no route for it yet.

### Confirmation

One contract suite for `MemoryHub` and `HttpHub` against a loopback server that answers with recorded answers of the hub's own API and enforces single-use refresh tokens; tests for overlapping, abandoned and late renewals; component tests; `page.test.ts` for the policy. A test compares the vocabularies with the spine's.

## Pros and cons of the options

### 2. HTTP everywhere

- Good: one adapter.
- Bad: the hub must allow the webview's origin, and the tokens would live in the webview instead of the IDE's `SecretStorage`.

### 3. Applying events

- Good: no read per event.
- Bad: columns are cut to the newest jobs and an event does not say which stage a job left, so counts drift and a second read is needed anyway.

### Tokens in `sessionStorage`

- Good: survives a reload.
- Bad: any script on the origin can read it, and a duplicated tab copies the refresh token, which ends the session in both tabs.

### Tokens in a cookie

- Good: scripts cannot read it, and it survives a reload.
- Bad: the hub needs new routes and protection against cross-site requests. The best next step if reloading becomes a nuisance.

## More information

ADR-0014 (auth), ADR-0045 (hub), ADR-0046 (dashboard), ADR-0047 (event API, slice 5.1), ADR-0049 (design tokens).
