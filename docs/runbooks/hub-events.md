# Report jobs to the hub (slice 5.2)

Off until you set it up. Jobs run the same without it. Decision: ADR-0053.

## Set up

1. An admin creates a client for you ([local-dev](local-dev.md), "Client credentials") and hands over the client id and the secret.
2. Set the variables in the terminal where you run the factory. They last until you close it. Use a terminal of its own, not one inside the IDE: a project's settings can change the variables of the IDE's terminals, and so the address your secret goes to.

```powershell
$env:XYPE_HUB_URL = "https://localhost:8000"
```

```powershell
$env:XYPE_HUB_CLIENT_ID = "xc_..."
```

This asks for the secret without showing it or leaving it in the history:

```powershell
$env:XYPE_HUB_CLIENT_SECRET = [Net.NetworkCredential]::new("", (Read-Host "Client secret" -AsSecureString)).Password
```

For the local stack, also trust its CA (an absolute path):

```powershell
$env:XYPE_HUB_CA_FILE = (Resolve-Path deploy/certs/ca.crt).Path
```

3. Check it from the project's folder:

```powershell
node packages/factory-spine/src/cli.ts hub
```

To report from the Factory panel too, start the IDE from that terminal. Then every extension and terminal of that IDE can read the secret. `setx` would keep the variables for every program, in clear in the registry; prefer a password manager that sets them for one terminal.

Every factory project you work on in that terminal is reported, by its GitHub `owner/name`.

## What `hub` says

| You see | Do |
|---|---|
| `sent now: 12, refused: 0, waiting: 0` | It works |
| `not set up` | None of the variables is set |
| `nothing is reported: XYPE_HUB_...` | Correct the variable it names |
| `no usable answer` | Check the address, the CA file and that the hub runs. Events wait on this machine |
| `refused the sign-in` | Check the id and the secret; an admin may have rotated or disabled the client |
| `origin is not a github.com repository` | Only GitHub projects are reported. What waits from others is still sent |
| `refused: 1` or more | The hub did not accept an event: it is older than the spine, or this machine's clock is more than 10 minutes fast. The events are kept; correct that and run `hub` again, which tries them again |
| `the hub asked to wait` | Many events waited; run `hub` again in a minute |

Events that wait are sent by the next command that changes a job, or by `hub`. They are in `~/.xype/hub-outbox/` (or under `XYPE_HOME`), one small file each, metadata only. To stop reporting, unset the variables; delete the folder to drop what waits.
