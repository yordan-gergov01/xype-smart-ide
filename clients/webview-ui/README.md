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

The development server against a running hub (docs/runbooks/local-dev.md). `XYPE_HUB_URL` is where the development server forwards `/api`; Node checks the hub's certificate against the dev CA. In PowerShell, from the repository root, in a terminal of its own (the CA stays trusted in it):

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

## Served by the hub

The hub's edge proxy serves the build on the API's own origin (ADR-0034); how to open it is in docs/runbooks/local-dev.md. `deploy/docker/edge/Dockerfile` builds it from the locked dependencies, and `nginx.conf` next to it sends the headers.

- The policy lives in `vite.config.ts` and again in `nginx.conf`, with `frame-ancestors 'none'` added; `page.test.ts` compares them.
- `/` is checked again on every load; files in `assets/` have a hash in their name and are cached for a year.
- A new file or folder that the build needs must also be allowed in `Dockerfile.dockerignore`.

## For slice 5.4 (the IDE)

Add a `Host` for the webview and pick it in `main.tsx`. Its `Hub` can pass every call to the extension, which holds the session in `SecretStorage`; run `hubContract` on it. The webview's own policy replaces the page's `'self'` sources, and the page's `<meta>` policy must be removed or rewritten with it.
