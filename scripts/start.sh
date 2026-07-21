#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$project_root"

# Load .env so GROQ_API_KEY / GROQ_MODEL are available without manual `export`.
# (This was the reason the LLM agent silently didn't start.)
if [[ -f .env ]]; then
  set -a
  # shellcheck disable=SC1091
  source .env
  set +a
fi

stop_listener() {
  local port="$1"
  local pids
  pids="$(lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)"
  if [[ -z "$pids" ]]; then
    return
  fi

  echo "Stopping existing listener(s) on port $port: $pids"
  kill $pids 2>/dev/null || true
  for _ in {1..20}; do
    sleep 0.1
    if ! lsof -tiTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
      return
    fi
  done

  # A tsx/npm process tree may leave its child alive after the parent exits.
  pids="$(lsof -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null || true)"
  if [[ -n "$pids" ]]; then
    echo "Force-stopping remaining listener(s) on port $port: $pids"
    kill -9 $pids 2>/dev/null || true
  fi
}

cleanup() {
  stop_listener 3100
  stop_listener 5173
}
trap cleanup EXIT INT TERM

stop_listener 3100
stop_listener 5173

# MODE is the single switch for the whole stack. Set it here or in .env:
#   DINOZ_MODE=human  (default) → you play in the browser.
#   DINOZ_MODE=llm              → the LLM agent plays; the browser spectates.
MODE="${DINOZ_MODE:-human}"
if [[ "$MODE" != "human" && "$MODE" != "llm" ]]; then
  echo "Invalid DINOZ_MODE='$MODE' (use 'human' or 'llm'). Defaulting to human."
  MODE="human"
fi
echo "Starting Dinoz in MODE=$MODE"

# Server in WATCH mode: edits to server/ hot-reload automatically, so the
# browser always talks to current code (stale server = the top "my fix didn't
# take effect" cause). The server's mode decides who may drive.
DINOZ_DEBUG="${DINOZ_DEBUG:-1}" DINOZ_MODE="$MODE" PORT=3100 npm -w @dinoz/server run dev &
server_pid=$!
npm -w @dinoz/client run dev -- --host 127.0.0.1 &
client_pid=$!

if [[ "$MODE" == "llm" ]]; then
  if [[ -z "${GROQ_API_KEY:-}" ]]; then
    echo "ERROR: DINOZ_MODE=llm but GROQ_API_KEY is not set. Put it in .env and retry." >&2
    exit 1
  fi
  echo "LLM mode — the agent will drive the 'default' session; the browser spectates."
  # Wait for the server to accept connections before launching the agent, else
  # it races the server boot and exits on ECONNREFUSED.
  for _ in {1..40}; do
    if lsof -tiTCP:3100 -sTCP:LISTEN >/dev/null 2>&1; then break; fi
    sleep 0.25
  done
  # The server pins everyone to one canonical session, so no session id needed.
  DINOZ_DEBUG="${DINOZ_DEBUG:-1}" DINOZ_WS_URL=ws://127.0.0.1:3100/ws npm -w @dinoz/agent-llm start &
  agent_pid=$!
else
  echo "Human mode — play in the browser. (Set DINOZ_MODE=llm to watch the LLM play.)"
fi

echo "Dinoz is ready at http://127.0.0.1:5173"
wait
