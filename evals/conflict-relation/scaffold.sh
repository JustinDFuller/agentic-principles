#!/usr/bin/env bash
set -euo pipefail
R="$(cd "$(dirname "$0")/../.." && pwd)"
node "$R/evals/fixtures/build.ts" conflict-relation
