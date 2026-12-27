# Dashboard (slices 5.3 and 5.4)

Decisions: ADR-0046, ADR-0051, ADR-0054. The hub's contract: `docs/interfaces.md`, "event API" (slice 5.1).

## In scope

1. Sign-in with the hub's client credentials; tokens in memory only.
2. **Board**: open jobs by stage, with status, time in it, risk band, review round, estimated cost, and links to the issue and the pull request.
3. **Spending**: estimated cost by day, model and stage. Every amount is called "estimated cost".
4. **Cycle time**: median and 90th percentile, in total and per stage, work apart from waiting for a person.
5. Live through the hub's server-sent events; the shell says "Live" or "Reconnecting…".
6. A host seam, with the browser host (5.3) and the IDE's (5.4): `XYPE: Open Dashboard` opens it in a tab, with or without a project.

## Out of scope

- Inbox (Phase 6) and Productivity (no definition yet).
- Serving the build from the hub: a slice of its own (ADR-0034).
- Local jobs without a hub: the Factory panel shows them.

## Acceptance criteria

- A1. Wrong credentials, a hub that is down and an ended session each have their own message.
- A2. No token or secret is in browser storage, a cookie or an address.
- A3. Requests that meet an expired token cause one renewal.
- A4. An event in the hub is on the open view without a reload; a broken stream is reopened, waiting longer each time.
- A5. An answer of another shape is refused; a link that is not the job's own github.com address is never shown.
- A6. Every view has a loading, an empty and an error state; an older answer stays visible when a newer one fails.
- A7. Everything works with the keyboard, with visible focus, in the light and the dark theme, with colours from the design tokens only.
- A8. In the IDE no token reaches the page, a project cannot name the hub, and a hidden or closed tab leaves no stream open.
- A9. In the IDE a new window needs no sign-in until the person signs out or the hub refuses the saved secret.
