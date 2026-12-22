#!/usr/bin/env sh
# The factory's gate runs this on a clean checkout of each build (ADR-0044), so it
# installs what it needs.
# Exit 0 passes; anything else sends the log back to the builder.
#
# Replace the two lines below with this project's checks, for example:
#   npm ci && npm run lint && npm test
# Until then the gate fails on purpose, so nothing passes unchecked.
set -eu
echo "checks.sh: fill in this project's checks (.factory/checks.sh)" >&2
exit 1
