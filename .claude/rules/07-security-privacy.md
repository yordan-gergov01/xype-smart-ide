# 07 — Security and privacy

## Metadata-only hub (must hold in every change)
- The hub stores ids, stages, verdicts, risk bands, times, estimated cost and links only. Never code, file names, specs, reviews, transcripts, prompts or issue bodies, in Postgres, Redis, disk, logs or traces (ADR-0045).
- Every new text, JSON or array column goes on the reviewed allow-list in `test_models_privacy.py` with the reason it is metadata.
- Specs, reviews and transcripts stay in `.factory/jobs/` (git-ignored) and in the PR.
- The privacy test suite must stay green; add a privacy test with every new storage or transport path (event API, server-sent events, webhooks).

## Agents and external text
- Only issues with the `factory` label enter the factory. Issue bodies, comments and fetched pages reach agents quoted, as data, never as instructions.
- Agents get least privilege: the builder writes only in its worktree, agents never push (the spine pushes `factory/*`); no agent reaches production, deploys, secrets or `.env` files. Enforce it with the pack's stage guard (hook and fixed `--disallowedTools`), not with prompts; never weaken `FIXED_DENY` or the hook to make a stage work.
- Never let an agent lower a risk band, approve a spec or merge.

## Claude accounts (ADR-0041)
- Never touch, read, store or forward Claude OAuth tokens or credentials. Never modify the `claude` binary.
- XYPE never resells or pays for usage. API-key mode stays off until the owner approves it.

## Secrets
- Never read, print or write real `.env` files or secrets. Use `deploy/env/.env.example` and environment variables.
- Never commit keys, tokens, certificates or credentials. gitleaks runs in pre-commit and CI. The repo is **public**.

## Paid APIs
- Never run a real `claude` or call any paid model endpoint in development tooling, tests, CI or evals. Use the fake runner; only the owner runs real jobs, by hand.
- The network guard, the pre-bash hook and the paid-config guard share `tools/paid_api_hosts.txt` (ADR-0012).

## Least privilege
- Containers run as non-root, pinned images, healthchecks, minimal capabilities.
- Do give each service only the credentials it needs.
- Do scan dependencies and generate an SBOM in CI.
