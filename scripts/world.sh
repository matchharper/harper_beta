#!/bin/bash
# A world of made-up people on one clock (scripts/evaluation/harperComparison/world.ts).
#   scripts/world.sh up <world> <port> [budget-usd]   starts the world named docs/evaluation/harper-redesign-comparison/worlds/<world>.json
#   scripts/world.sh <port> <command …>                sends one command and prints what comes back (try: help)
cd "$(dirname "$0")/.."
if [ "$1" = "up" ]; then
  LOG="${TMPDIR:-/tmp}/harper-worlds"; mkdir -p "$LOG"
  export NODE_PATH=./node_modules/next/dist/compiled NODE_OPTIONS=--conditions=react-server
  exec pnpm exec tsx --tsconfig scripts/tsconfig.json scripts/evalHarperRedesign.ts --arm harper --run worlds --dataset scenarios-connections-2 \
    --env-file .env.local --schema-sql .local/full-stack/private/schema.sql \
    --world "docs/evaluation/harper-redesign-comparison/worlds/$2.json" --port "$3" --budget "${4:-4}" > "$LOG/$2.txt" 2>&1
fi
PORT=$1; shift
python3 - "$PORT" "$@" <<'PY'
import json, sys, urllib.request
port, args = sys.argv[1], sys.argv[2:]
request = urllib.request.Request(f"http://127.0.0.1:{port}/", data=json.dumps(args).encode(), method="POST")
try:
    with urllib.request.urlopen(request, timeout=3600) as response:
        sys.stdout.write(response.read().decode())
except OSError as error:
    sys.exit(f"세계에 닿지 못했습니다 (포트 {port}): {error}. 아직 뜨는 중이면 잠시 뒤 다시 해 보세요.")
PY
