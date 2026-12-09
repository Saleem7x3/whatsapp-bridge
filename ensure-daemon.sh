#!/usr/bin/env bash
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
URL="${WA_BRIDGE_URL:-http://127.0.0.1:3847}"
LOCK_FILE="$DIR/data/supervisor.lock"

if [ "${1:-}" = "--supervise" ]; then
  mkdir -p "$DIR/data"
  exec 9>"$LOCK_FILE"
  if ! flock -n 9; then
    exit 0
  fi

  CHILD_PID=""
  STOPPING=0
  cleanup() {
    STOPPING=1
    if [ -n "$CHILD_PID" ] && kill -0 "$CHILD_PID" 2>/dev/null; then
      kill "$CHILD_PID" 2>/dev/null || true
    fi
    exit 0
  }
  trap cleanup INT TERM

  while true; do
    WA_EXTERNAL_DISPATCH="${WA_EXTERNAL_DISPATCH:-1}" node "$DIR/src/daemon.js" &
    CHILD_PID=$!
    set +e
    wait "$CHILD_PID"
    EXIT_CODE=$?
    set -e
    CHILD_PID=""
    if [ "$STOPPING" -eq 1 ]; then
      exit 0
    fi
    echo "[wa-supervisor] daemon exited (code $EXIT_CODE), restarting in 3s..."
    sleep 3
  done
fi

if curl -sf "$URL/status" >/dev/null 2>&1; then
  exit 0
fi

mkdir -p "$DIR/data"
nohup "$DIR/ensure-daemon.sh" --supervise >> "$DIR/data/daemon.log" 2>&1 &

for _ in $(seq 1 20); do
  if curl -sf "$URL/status" >/dev/null 2>&1; then
    exit 0
  fi
  sleep 0.5
done

echo "Failed to start whatsapp-bridge daemon" >&2
exit 1
