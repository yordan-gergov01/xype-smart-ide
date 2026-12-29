# `xype-factory init` and the overlay (slice 3.5b)

ADR-0043 (pack and overlay), brief §2.4, §3.14. The stage guard is in [spec.md](spec.md).

## Goal

`xype-factory init [--root <dir>]` gives a project its `.factory/` overlay from the pack's templates, and this repository carries its own.

## What init writes

| File | From | Content |
|---|---|---|
| `.factory/config.json` | `defaultConfig()` in the pack | pack version, `parallel_jobs` 3, `review_rounds` 2, per agent stage: `model`, `max_turns`, `max_budget_usd` (review also `model_high_risk`) |
| `.factory/checks.sh` | the project's manifests, or the pack template | the checks found ([project setup](../project-setup/spec.md)); without any, the template, which fails until filled in, so a gate never passes by default |
| `.factory/README.md` | pack template | what each file is, that `jobs/` is git-ignored, and that agents cannot change the overlay |
| `.gitignore` | — | appends `.factory/jobs/` when no line already ignores it |

Rules:

- `--root` must be an existing folder (`ProjectNotFoundError`); it may itself be a link, which is resolved first. `.factory`, `.gitignore` and every target are checked with `lstat`: a link is refused, never followed.
- If any overlay file already exists, init writes nothing and names it (`OverlayExistsError`). Upgrades are a human diff (ADR-0043), not an overwrite.
- If `.gitignore` ignores all of `.factory`, init writes nothing (`OverlayIgnoredError`): the overlay would never be committed.
- If a write fails partway, init removes what it wrote (and `.factory` if it created it), so it can run again.
- The ignore block keeps the file's line endings (CRLF or LF).
- Files are created exclusively (`wx`); `checks.sh` gets mode 755 where the file system keeps modes.
- Prints each created path; exit codes as for the other commands.

## Config (`.factory/config.json`)

`parseFactoryConfig(text)` in the spine validates it at the file edge (the orchestrator reads it from 4.x):

- object with exactly `pack`, `parallel_jobs`, `review_rounds`, `stages`; unknown keys refused;
- `pack` is `MAJOR.MINOR.PATCH`;
- `parallel_jobs` an integer 1–8; `review_rounds` an integer from 1 to `JOBS.maxReviewRounds` (2, `packages/config`);
- `stages` has exactly `intake`, `spec`, `build`, `review`, `refute`, `risk`; each has a `model` (lowercase letters, digits, `.` and `-`, not starting with `-`), `max_turns` an integer 1–500, `max_budget_usd` a number 0.01–100 with at most two decimals; only `review` may add `model_high_risk`;
- larger than 64 KiB (UTF-8 bytes) or not JSON: refused; the reader (4.x) checks the size before reading. `ConfigInvalidError` names the problem, never the file's content.

Default models follow brief §3: intake, review and refute Sonnet 5.6 (Opus 5.6 to review high risk), spec, build and risk Opus 5.6.

## This repository

`init` run here creates `.factory/`; then `checks.sh` is filled with the repository's fast checks, the same as CI's Node and repo-checks jobs (`npm ci`, `npm run check`, size limits, both paid-API guards, the repo check tests). The server's Python checks join with the gate in 3.6, which prepares the venv.

## Tests

- Pack: the default config passes `parseFactoryConfig`; the pack version matches `package.json`; templates exist and `checks.sh` exits non-zero.
- Spine: init writes the files and the ignore line into an empty folder; refuses an existing overlay file, a linked `.factory` or `.gitignore`, a missing root; leaves an existing ignore line alone; the CLI prints the paths.
- Config: valid default; each rule above refused with a typed error.
