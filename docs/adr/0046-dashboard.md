# 0046 — Dashboard: one React app in the IDE and in the browser

- Status: Accepted (the owner, 2026-12-16)
- Date: 2026-12-16
- Deciders: project owner
- Brief reference: §1.4, §2.6

## Context and problem statement

Developers want the factory's board inside the IDE; leads want it in a browser without an IDE. Two separate UIs would drift.

## Decision drivers

- One codebase for both places.
- The same look as the IDE, from the shared design tokens.
- Works on the hub's metadata only.

## Considered options

1. **One React + TypeScript + Vite app in `clients/webview-ui`, served by the hub and embedded in an IDE webview.**
2. Separate IDE webview and admin web app.

## Decision outcome

Chosen option: **1**.

- **Views**: Board, Inbox, Productivity, Cycle time, Spending (estimated cost).
- **Data**: the hub's REST and server-sent events (ADR-0045). Inside the IDE, the panel can also read local `.factory/jobs/` through the extension when no hub is configured.
- **Look**: brand tokens from `packages/design-tokens`.
- **Actions**: approvals and merges stay in the IDE and on GitHub; the dashboard links to them.
- `clients/admin-dashboard` from the old plan is not built.

### Consequences

- Good: one UI to build and test.
- Bad: the webview host and the browser differ (CSP, messaging); a thin adapter per host is needed.

### Confirmation

Component tests with vitest; Playwright against the browser build (Phase 7).

## Pros and cons of the options

### One app

- Good: no drift.
- Bad: two hosts to support.

### Two apps

- Bad: duplicated views and data code.

## More information

ADR-0045 (hub), brief §8 (UX).
