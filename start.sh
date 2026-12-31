#!/usr/bin/env bash
# One command to run the twin: serves the prebuilt bundle and data, and answers spatial queries in-process (ADR-0005).
set -euo pipefail
cd "$(dirname "$0")"
PORT="${PORT:-8080}"

command -v node >/dev/null || { echo "Install Node.js 20.19.x or 22.12+." >&2; exit 1; }
node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major === 20 && minor >= 19 || major === 22 && minor >= 12 || major > 22 ? 0 : 1)' || {
  echo "Node.js ^20.19.0 or >=22.12.0 required, found $(node -v)." >&2
  exit 1
}

[ -f data/features/buildings.json ] || { echo "Data bundle not found under data/. See README, section Data." >&2; exit 1; }

if [ ! -f "${TWIN_DIST_DIR:-dist}/index.html" ]; then
  echo "Prebuilt bundle missing under dist/. See README, section 运行, for an explicit build." >&2
  exit 1
fi

echo "Open http://127.0.0.1:${PORT}/   Tour: http://127.0.0.1:${PORT}/?tour=1"
exec env PORT="$PORT" node server/index.mjs
