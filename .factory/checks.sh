#!/usr/bin/env sh
# The factory's gate runs this on a clean checkout of each build (ADR-0044).
# Exit 0 passes; anything else sends the log back to the builder.
#
# The fast checks CI runs, plus the server's Python checks when a path CI gates them on
# changed since XYPE_BASE_SHA (set by the spine). Without that commit the server checks
# always run.
set -eu
npm ci
npm run check
python tools/check_size.py
python tools/check_paid_api.py
python tools/check_paid_config.py
python -m unittest tools/test_repo_checks.py

server_checks=yes
if [ -n "${XYPE_BASE_SHA:-}" ]; then
  # Names unquoted where git allows; the pattern also takes a quoted one. No pipe, so a
  # failing git command still stops the gate under set -e.
  changed=$(git -c core.quotePath=false diff --name-only --no-renames "$XYPE_BASE_SHA" --)
  untracked=$(git -c core.quotePath=false ls-files --others --exclude-standard)
  if ! printf '%s\n%s\n' "$changed" "$untracked" | grep -Eq '^"?(server/|deploy/|tools/|\.github/workflows/)'; then
    server_checks=no
  fi
fi
if [ "$server_checks" = yes ]; then
  # The gate runs on a clean checkout, so the server's environment is made here.
  if [ ! -e server/.venv/bin/python ] && [ ! -e server/.venv/Scripts/python.exe ]; then
    if command -v py >/dev/null 2>&1; then
      py -3.12 -m venv server/.venv
    else
      python3.12 -m venv server/.venv
    fi
    venv=server/.venv/bin/python
    [ -e "$venv" ] || venv=server/.venv/Scripts/python.exe
    "$venv" -m pip install --quiet --require-hashes -r server/requirements/dev.txt
    "$venv" -m pip install --quiet --no-deps -e server
  fi
  python tools/server_tool.py ruff check .
  python tools/server_tool.py ruff format --check .
  python tools/server_tool.py mypy
  python tools/server_tool.py lint-imports
  python tools/server_tool.py pytest
fi
