#!/usr/bin/env bash
# Runs the whole chain on one Linux machine:
#   dashboard server -> CAN bridge -> vcan buses -> pod_sim (if built)
# Ctrl+C stops everything this script started.
#
#   scripts/start.sh          use vcan0-2 (created if missing)
#   QH_CAN_REAL=1 scripts/start.sh   use can0-2 instead
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${PORT:-3000}"
pids=()

stop() {
  trap - INT TERM EXIT
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait 2>/dev/null || true
}
trap stop INT TERM EXIT

if [ -z "${QH_CAN_REAL:-}" ]; then
  "$ROOT/scripts/vcan-up.sh"
  export QH_CAN_STATES="${QH_CAN_STATES:-vcan0}"
  export QH_CAN_SENSORS="${QH_CAN_SENSORS:-vcan1}"
  export QH_CAN_INTERNAL="${QH_CAN_INTERNAL:-vcan2}"
fi
export QH_SERVER_PORT="${QH_SERVER_PORT:-$PORT}"

make -C "$ROOT/can-bridge" --no-print-directory

[ -d "$ROOT/node_modules" ] || npm --prefix "$ROOT" install
PORT="$PORT" node "$ROOT/server/index.js" &
pids+=($!)

# Give the server a moment so the bridge connects on its first try
# (it retries every 3 s anyway).
sleep 1
"$ROOT/can-bridge/main_can" &
pids+=($!)

# The simulated follower boards, once they exist.
if [ -x "$ROOT/can-bridge/pod_sim" ]; then
  "$ROOT/can-bridge/pod_sim" &
  pids+=($!)
else
  echo "pod_sim not built: commands will time out with Fail and sensors show No data."
fi

echo "Dashboard: http://localhost:$PORT/pod-interface"
wait -n
