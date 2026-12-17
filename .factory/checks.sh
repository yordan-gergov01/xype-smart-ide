#!/usr/bin/env sh
# The factory's gate runs this in the job's worktree after each build (ADR-0044).
# Exit 0 passes; anything else sends the log back to the builder.
#
# The fast checks CI also runs. The server's Python checks join in slice 3.6, when the
# gate prepares the server venv.
set -eu
npm ci
npm run check
python tools/check_size.py
python tools/check_paid_api.py
python tools/check_paid_config.py
python -m unittest tools/test_repo_checks.py
