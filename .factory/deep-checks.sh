#!/usr/bin/env sh
# Slower checks for changes on the medium and high risk bands (ADR-0044), run after
# checks.sh in the same clean checkout. Exit 0 passes.
#
# The spine's own rules (job states, risk bands) are the part where a rare order of events
# hurts most, so their property tests run many more times here than in checks.sh.
set -eu
XYPE_PROPERTY_RUNS=5000 npm run test --workspace packages/factory-spine -- transitions.property

# A change to one of those rules, or to its tests, must leave tests that notice when the rule
# is wrong: the rule is altered in many ways and most of them must fail a test (ADR-0055).
if [ -n "${XYPE_BASE_SHA:-}" ]; then
  rules='^packages/factory-spine/src/(transitions|risk|reach|glob|escape-hatches|review-docs)\.ts$'
  changed=$(git -c core.quotePath=false diff --name-only --no-renames "$XYPE_BASE_SHA" --)
  files=$(printf '%s\n' "$changed" | sed -E 's/(\.property)?\.test\.ts$/.ts/' |
    grep -E "$rules" | sort -u | paste -sd, -) || files=
  if [ -n "$files" ]; then
    npm run mutation -- --mutate "$files"
  fi
fi
