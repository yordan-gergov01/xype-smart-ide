#!/usr/bin/env sh
# Installs this repository's libraries in each new box of the factory. Only here can the
# package registries be reached, and nothing else (ADR-0058).
set -eu
npm ci --no-audit --no-fund
python -m venv server/.venv
venv=server/.venv/bin/python
"$venv" -m pip install --quiet --require-hashes -r server/requirements/dev.txt
"$venv" -m pip install --quiet --no-deps -e server
