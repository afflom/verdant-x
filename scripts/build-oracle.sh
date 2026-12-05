#!/usr/bin/env sh
# Rebuilds test/e2e/oracle/verdantui-oracle.mjs from a VerdantUI checkout (Apache-2.0).
# Usage: scripts/build-oracle.sh /path/to/VerdantUI
set -eu
SRC="${1:?path to a VerdantUI checkout}"
REV="$(git -C "$SRC" rev-parse HEAD)"
OUT="$(dirname "$0")/../test/e2e/oracle/verdantui-oracle.mjs"
"$(dirname "$0")/../node_modules/.bin/esbuild" "$(dirname "$0")/../test/e2e/oracle/index.ts" \
  --bundle --platform=node --format=esm --alias:@verdantui="$SRC" --log-level=error \
  --banner:js="// Generated from afflom/VerdantUI @ $REV (Apache-2.0) by scripts/build-oracle.sh. Do not edit." \
  --outfile="$OUT"
echo "oracle built from VerdantUI $REV -> $OUT"
