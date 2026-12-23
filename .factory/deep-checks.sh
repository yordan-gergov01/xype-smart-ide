#!/usr/bin/env sh
# Slower checks for changes on the medium and high risk bands (ADR-0044), run after
# checks.sh in the same clean checkout. Exit 0 passes.
#
# The spine's own rules (job states, risk bands) are the part where a rare order of events
# hurts most, so their property tests run many more times here than in checks.sh.
set -eu
XYPE_PROPERTY_RUNS=5000 npm run test --workspace packages/factory-spine -- transitions.property
