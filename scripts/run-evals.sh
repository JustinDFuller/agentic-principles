#!/usr/bin/env bash
# Runs the eval suite. Usage: scripts/run-evals.sh [--model haiku|sonnet|opus] [extra claude plugin eval args...]
set -euo pipefail

REPO="$(cd "$(dirname "$0")/.." && pwd)"
NODE_BIN="$(command -v node)"
NODE_REAL="$(node -e 'process.stdout.write(require("fs").realpathSync(process.argv[1]))' "$NODE_BIN")"
# The parent of the directory holding node, so an nvm version directory is covered.
NODE_DIR="$(dirname "$(dirname "$NODE_REAL")")"

MODEL=haiku
ARGS=()
while [ $# -gt 0 ]; do
  case "$1" in
    --model) MODEL="$2"; shift 2 ;;
    *) ARGS+=("$1"); shift ;;
  esac
done

echo "Note: this spends model usage (the agent under test plus the judge)." >&2

exec claude plugin eval "$REPO" --no-publish --scaffold --trust-plugin \
  --allow-tools "Bash" "Read(//${NODE_DIR#/}/**)" "Read(//${REPO#/}/**)" \
  --model "$MODEL" ${ARGS[@]+"${ARGS[@]}"}
