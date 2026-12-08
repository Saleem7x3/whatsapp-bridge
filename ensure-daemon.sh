#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
URL="${WA_BRIDGE_URL:-http://127.0.0.1:3847}"

if curl -sf "$URL/status" >/dev/null 2>&1; then
  exit 0
fi

mkdir -p "$DIR/data"
WA_EXTERNAL_DISPATCH="${WA_EXTERNAL_DISPATCH:-1}" nohup node "$DIR/src/daemon.js" >> "$DIR/data/daemon.log" 2>&1 &

for _ in $(seq 1 20); do
  if curl -sf "$URL/status" >/dev/null 2>&1; then
    exit 0
  fi
  sleep 0.5
done

echo "Failed to start whatsapp-bridge daemon" >&2
exit 1
