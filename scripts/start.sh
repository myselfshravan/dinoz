#!/usr/bin/env bash
#
# Dinoz — clean one-shot start.
#
#   ./scripts/start.sh              # human mode (you play in the browser)
#   DINOZ_MODE=llm ./scripts/start.sh   # LLM plays; the browser spectates
#   ./scripts/start.sh --stop       # just free the ports and exit (no start)
#
# It frees the ports gracefully first, then starts server + client (+ LLM agent
# in llm mode). Ctrl+C tears the whole tree down cleanly — no orphan watchers
# left holding the ports.
#
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$project_root"

SERVER_PORT="${PORT:-3100}"
CLIENT_PORT="${CLIENT_PORT:-5173}"

# ---- helpers ---------------------------------------------------------------

# Recursively kill a pid and all of its descendants (npm → tsx/vite → esbuild).
kill_tree() {
  local pid="$1" sig="${2:-TERM}" child
  for child in $(pgrep -P "$pid" 2>/dev/null || true); do
    kill_tree "$child" "$sig"
  done
  kill -"$sig" "$pid" 2>/dev/null || true
}

# Free a TCP port: polite SIGTERM, wait, then SIGKILL any survivor.
free_port() {
  local port="$1" quiet="${2:-}" pids
  pids="$(lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)"
  [[ -z "$pids" ]] && return 0
  [[ "$quiet" == "quiet" ]] || echo "  · port $port busy (pids: $pids) — freeing…"
  kill $pids 2>/dev/null || true
  for _ in {1..20}; do
    sleep 0.1
    lsof -tiTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1 || { [[ "$quiet" == "quiet" ]] || echo "  · port $port freed"; return 0; }
  done
  pids="$(lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)"
  [[ -n "$pids" ]] && kill -9 $pids 2>/dev/null || true
  [[ "$quiet" == "quiet" ]] || echo "  · port $port force-freed"
}

server_pid=""; client_pid=""; agent_pid=""
cleaned=""
cleanup() {
  [[ -n "$cleaned" ]] && return    # run once, even if EXIT fires after INT
  cleaned=1
  trap - EXIT INT TERM             # prevent re-entry
  echo ""
  echo "⏻ Shutting down…"
  # First a polite TERM to each process tree, then force anything still holding
  # a port. free_port already escalates TERM → wait → KILL, so ports always end
  # up free regardless of how the child trees were spawned (npm → tsx/vite).
  for pid in "$server_pid" "$client_pid" "$agent_pid"; do
    [[ -n "$pid" ]] && kill_tree "$pid" TERM
  done
  sleep 0.5
  for pid in "$server_pid" "$client_pid" "$agent_pid"; do
    [[ -n "$pid" ]] && kill_tree "$pid" KILL
  done
  free_port "$SERVER_PORT" quiet
  free_port "$CLIENT_PORT" quiet
  echo "✓ Ports $SERVER_PORT and $CLIENT_PORT are free. Bye."
}
trap cleanup EXIT INT TERM

# ---- --stop: free ports and exit ------------------------------------------

if [[ "${1:-}" == "--stop" ]]; then
  echo "Freeing Dinoz ports…"
  free_port "$SERVER_PORT"
  free_port "$CLIENT_PORT"
  trap - EXIT INT TERM
  echo "✓ Done."
  exit 0
fi

# ---- env + mode ------------------------------------------------------------

# Load .env so GROQ_API_KEY / GROQ_MODEL are available without manual `export`.
if [[ -f .env ]]; then
  set -a; source .env; set +a
fi

MODE="${DINOZ_MODE:-human}"
if [[ "$MODE" != "human" && "$MODE" != "llm" ]]; then
  echo "Invalid DINOZ_MODE='$MODE' (use 'human' or 'llm'). Defaulting to human." >&2
  MODE="human"
fi

if [[ ! -d node_modules ]]; then
  echo "Installing dependencies (first run)…"
  npm install
fi

# ---- clean the ports BEFORE starting --------------------------------------

echo "▸ Freeing ports…"
free_port "$SERVER_PORT"
free_port "$CLIENT_PORT"

echo "▸ Starting Dinoz — MODE=$MODE  (server :$SERVER_PORT, client :$CLIENT_PORT)"

# ---- start server + client -------------------------------------------------

# Server in WATCH mode so edits hot-reload (a stale server is the #1 "my fix
# didn't take effect" cause). The server's mode decides who may drive.
DINOZ_DEBUG="${DINOZ_DEBUG:-1}" DINOZ_MODE="$MODE" PORT="$SERVER_PORT" \
  npm -w @dinoz/server run dev &
server_pid=$!

npm -w @dinoz/client run dev -- --host 127.0.0.1 --port "$CLIENT_PORT" &
client_pid=$!

# ---- LLM agent (llm mode only) --------------------------------------------

if [[ "$MODE" == "llm" ]]; then
  if [[ -z "${GROQ_API_KEY:-}" ]]; then
    echo "ERROR: DINOZ_MODE=llm but GROQ_API_KEY is not set. Put it in .env and retry." >&2
    exit 1
  fi
  echo "▸ LLM mode — waiting for the server, then starting the agent…"
  for _ in {1..60}; do
    lsof -tiTCP:"$SERVER_PORT" -sTCP:LISTEN >/dev/null 2>&1 && break
    sleep 0.25
  done
  # The server pins everyone to one canonical session, so no session id needed.
  DINOZ_DEBUG="${DINOZ_DEBUG:-1}" DINOZ_WS_URL="ws://127.0.0.1:${SERVER_PORT}/ws" \
    npm -w @dinoz/agent-llm start &
  agent_pid=$!
  echo "  the agent drives; open the browser and it spectates (prompt/response live)."
else
  echo "  human mode — you play. (DINOZ_MODE=llm ./scripts/start.sh to watch the LLM.)"
fi

echo ""
echo "✓ Dinoz is ready →  http://127.0.0.1:${CLIENT_PORT}"
echo "  (Ctrl+C to stop everything cleanly.)"
echo ""

# Block until Ctrl+C (or a child dies). We poll instead of a bare `wait` so the
# INT/TERM trap always runs promptly regardless of how bash buffers `wait` while
# npm/tsx/vite hold the foreground. If any tracked child dies, we tear down too.
while true; do
  for pid in "$server_pid" "$client_pid" "$agent_pid"; do
    if [[ -n "$pid" ]] && ! kill -0 "$pid" 2>/dev/null; then
      echo "A process exited — shutting the rest down."
      exit 0   # triggers the cleanup trap
    fi
  done
  sleep 1
done
