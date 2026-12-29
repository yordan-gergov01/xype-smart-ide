#!/usr/bin/env sh
# Slower checks for changes on the medium and high risk bands (ADR-0044). The factory's
# gate runs this after checks.sh has passed, in a new closed box, also after install.sh.
# Exit 0 passes; anything else sends the log back to the builder.
#
# XYPE_BASE_SHA is the commit the job started from, XYPE_RULE_BAND is medium or high.
# Give slow tools a time limit, and only use tools the project installs itself. Examples:
#   semgrep scan --error --config rules.yml               # static analysis
#   crosshair check --per_condition_timeout 5 src/       # Python: looks for counterexamples
#   [ "$XYPE_RULE_BAND" != high ] || npx stryker run     # mutation testing, slow
# A tool that finds no counterexample has not proved anything; say so where you report it.
set -eu
echo "deep-checks.sh: no deep checks are set up for this project"
