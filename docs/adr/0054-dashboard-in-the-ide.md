# 0054 — Dashboard in the IDE: the extension asks the hub, the sign-in is kept in the IDE's secret storage

- Status: Accepted (the owner, 2026-12-25)
- Date: 2026-12-24
- Deciders: project owner
- Brief reference: §1.4, §2.6

## Context and problem statement

ADR-0046 puts the same dashboard in a browser and in the IDE, and ADR-0051 leaves the IDE's half open: who talks to the hub, where the sign-in is kept, and who says which hub it is. The page runs in a webview with an origin of its own, which the hub refuses. ADR-0014 keeps the client secret and the refresh token in the IDE's `SecretStorage`, but every window shares that storage, and a refresh token used twice ends the session of all of them.

## Decision drivers

- The page never holds a token.
- A project must not be able to choose where the client secret goes.
- Several windows work side by side.
- A person signs in once, not at every start.
- The browser's code, checks and tests are used again.

## Considered options

1. **The extension runs the browser's hub client and answers the page's messages; the client id and secret in `SecretStorage`, tokens in memory.**
2. The page calls the hub itself, which then allows the webview's origin.
3. As 1, with the refresh token in `SecretStorage` too, as ADR-0014 said.
4. As 1, with nothing stored: the person signs in in every window.

## Decision outcome

Chosen option: **1**.

- **Relay.** The page's `MessageHub` sends a call, the extension's `HubRelay` does it on a real `Hub` and sends the answer. The page can ask for a fixed list: sign in, sign out, the three reads, the stream, cancel. Anything else is dropped, and it can have 16 calls and one sign-in under way at most. The extension checks the hub's answers with the browser's code. No message carries a token. The person types the client secret into the page, so it passes through once, on its way to the extension; it never comes back. Calls of a page that is hidden, closed or loaded again end at once.
- **Sign-in.** `RememberingHub` keeps the client id and secret, with the hub's address, in `SecretStorage` (encrypted by the IDE, with a key from the system), and signs in with them when a window needs a session. Each window gets a token family of its own and keeps its tokens in memory. When the hub refuses the secret, a newer one saved by another window is tried; only the refused one is deleted. When the hub is away it stays, and the views say that the hub cannot be reached. "Sign out" deletes it; another open window keeps its own session until it is closed or the hub refuses it. This narrows ADR-0014: the refresh token is not stored.
- **Address.** The settings `xype.hub.url` and `xype.hub.caFile` have the scope `application`, so a project's settings are ignored. HTTPS only, on this machine too. The secret saved for one address is never sent to another; changing the address closes the tab. The dashboard does not open in a remote window (SSH, container), where the project's own machine would decide what a host name and a CA file are.
- **Connection.** Node's own HTTPS client in place of `fetch`, which cannot be given a CA certificate. The certificate is always checked and no redirect is followed.
- **Page.** The build of ADR-0051, shipped in the extension's `dist/dashboard`. Its policy allows the IDE's copies of its own files and no connection at all. It follows the IDE's light or dark theme; high contrast gets the nearer of the two.
- **Local jobs without a hub** (ADR-0046 allows them) are not shown here: the Factory panel shows them.

### Consequences

- Good: one hub client, one set of checks and one contract suite for both hosts.
- Good: a page taken over by an attacker gets no token and not the saved secret.
- Bad: such a page could still read the team's metadata, and a secret typed into it. It runs only the extension's own script and may connect to nothing.
- Bad: a program with the person's rights, another extension's code included, can try to read the saved secret. With it one reads the team's metadata and reports false job events in this person's name; it never changes a job or reaches code. `rotate-secret` ends it, except for access tokens already issued, which work for up to 15 minutes.
- Bad: the hub's address is set here and, for reporting jobs, again in the environment (ADR-0053).
- Bad: after a change of the address the old hub's secret stays saved until the next sign-in or sign-out replaces or deletes it.
- Bad: a tab that was hidden opens on the board again, because its page was thrown away.
- Bad: high-contrast themes get the brand's colours, not their own.

### Confirmation

`clients/webview-ui/src/hub/hub.contract.test.ts` runs the one `Hub` contract over the page, the relay and the client together, through JSON. `hub-relay.test.ts` checks that no token reaches the page and that unknown messages are dropped, `remembering-hub.test.ts` the saved sign-in, with two windows too, `clients/xype-ai/src/dashboard/dashboard.test.ts` the address, the keychain, the page's policy and the connection, and `src/extension/bundle.test.ts` the tab's life. By hand in VS Code 1.150 against a fake HTTPS hub: sign-in, the views, a live event, a hidden tab leaving no stream, both themes, a restart with the saved sign-in, sign-out.

## Pros and cons of the options

### The page calls the hub

- Bad: the hub must allow another origin, and the tokens live in the page.

### The refresh token stored too

- Good: no secret is sent when a window opens.
- Bad: two windows would use the same token, which ends both sessions (ADR-0014).

### Nothing stored

- Good: no secret on this machine from XYPE.
- Bad: a sign-in in every window and after every start.

## More information

ADR-0014 (auth), ADR-0036 (dev CA), ADR-0050 (Factory panel), ADR-0051 (dashboard client). Use: `docs/runbooks/local-dev.md`, "The dashboard".
