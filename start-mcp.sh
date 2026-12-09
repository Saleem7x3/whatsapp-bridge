#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
"$DIR/ensure-daemon.sh" >/dev/null 2>&1 || true
exec node "$DIR/src/mcp.js"
