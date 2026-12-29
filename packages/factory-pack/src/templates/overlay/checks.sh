#!/usr/bin/env sh
# The factory's gate runs this on each build, in a closed box without a network, after
# install.sh (ADR-0044, ADR-0058).
# Exit 0 passes; anything else sends the log back to the builder.
#
# Replace the two lines below with this project's checks, for example:
#   npm run lint && npm test
# Until then the gate fails on purpose, so nothing passes unchecked.
set -eu
echo "checks.sh: fill in this project's checks (.factory/checks.sh)" >&2
exit 1
