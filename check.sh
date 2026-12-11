#!/usr/bin/env bash
# Runs every check. The pre-commit hook runs it; CI runs it with STRICT=1,
# which also fails when a linter is missing instead of skipping it.
set -uo pipefail
cd "$(dirname "$0")" || exit 1

status=0
step() { echo "→ $*"; "$@" || status=1; }
optional() {
  if command -v "$1" >/dev/null 2>&1; then
    step "$@"
  elif [ "${STRICT:-0}" = 1 ]; then
    echo "✗ $1 is not installed"; status=1
  else
    echo "· $1 not installed, skipped (CI runs it)"
  fi
}

step bash -n probe.sh
optional shellcheck probe.sh check.sh .githooks/pre-commit
optional ruff check .
step python3 -B -m unittest discover -s tests -t . -q

[ "$status" = 0 ] && echo "✓ all checks passed" || echo "✗ checks failed"
exit "$status"
