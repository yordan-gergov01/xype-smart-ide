# webview-ui

The dashboard: every factory job of a team, from the hub's metadata (ADR-0046, ADR-0051). One React app for the browser and, from slice 5.4, the IDE. Views: **Board**, **Spending** (estimated cost), **Cycle time**. Inbox comes in Phase 6; Productivity is not defined yet.

| Folder | What |
|---|---|
| `src/hub/` | `Hub`, the seam to the hub; `HttpHub` with the token session, the stream reader and the checks of every answer |
| `src/hub/testing/` | `MemoryHub`, a loopback hub, the contract suite, and recorded answers of the hub's API |
| `src/host/` | `Host`, the seam to where the app runs; the browser host |
| `src/live/` | Following the hub, and reads that repeat when something changed |
| `src/ui/`, `src/views/` | Shared pieces and hand-drawn charts; the three views and the sign-in |
| `src/main.tsx` | The composition root: picks the host |

```bash
npm run build -w webview-ui   # dist/
npm test -w webview-ui
```

Against a running hub (docs/runbooks/local-dev.md), which must include the event API of slice 5.1. `XYPE_HUB_URL` is where the development server forwards `/api`; Node checks the hub's certificate against the dev CA. In PowerShell, from the repository root, in a terminal of its own (the CA stays trusted in it):

```powershell
$env:XYPE_HUB_URL = 'https://localhost:8000'
$env:NODE_EXTRA_CA_CERTS = "$PWD\deploy\certs\ca.crt"
npm run dev -w webview-ui
```

## Rules

- The views import `Hub` and `Host` only, never `HttpHub`.
- Tokens stay inside `HttpHub`, in memory. Never write them to storage or an address.
- No inline styles or scripts in the page, no address outside its own origin: the content security policy in `vite.config.ts` forbids both. React's `style` property is fine; it goes through the DOM.
- Colours come from `packages/design-tokens`. `warning` is too pale for text on white, so it only marks.
- A new stage, status or band in the spine needs the same word in `src/hub/hub.ts`; a test compares them.

## Remaining step: serving the build from the hub

Not done in 5.3, because the reads it needs are in slice 5.1. The edge proxy (`deploy/docker/edge/nginx.conf`) answers 404 for everything except `/healthz` and `/api/v1/`. To serve the dashboard:

1. Serve `dist/` read-only on the **same origin** as `/api/v1/`; the hub allows no other origin. The build uses relative addresses, so any path works.
2. Send the policy of `vite.config.ts` as a `Content-Security-Policy` header with `frame-ancestors 'none'` added, which a page cannot set for itself, and `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.
3. `index.html` with `Cache-Control: no-cache`; files in `assets/` have a hash in their name and may be cached for good.
4. Turn on HTTP/2 at the edge: each open tab holds one connection for its stream, and browsers allow about six per origin over HTTP/1.1.
5. Extend `server/tests/unit/deploy/test_compose.py` and the local-dev runbook.

## For slice 5.4 (the IDE)

Add a `Host` for the webview and pick it in `main.tsx`. Its `Hub` can pass every call to the extension, which holds the session in `SecretStorage`; run `hubContract` on it. The webview's own policy replaces the page's `'self'` sources, and the page's `<meta>` policy must be removed or rewritten with it.
