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

# Server in WATCH mode: edits to server/ hot-reload automatically, so the
# browser always talks to current code (stale server = the top "my fix didn't
# take effect" cause).
DINOZ_DEBUG="${DINOZ_DEBUG:-1}" PORT=3100 npm -w @dinoz/server run dev &
server_pid=$!
npm -w @dinoz/client run dev -- --host 127.0.0.1 &
client_pid=$!

if [[ -n "${GROQ_API_KEY:-}" ]]; then
  echo "GROQ_API_KEY loaded — starting the LLM agent on its own 'llm' session."
  echo "In the browser, click 🧠 LLM to watch it play (prompt/response shown live)."
  # Wait for the server to accept connections before launching the agent, else
  # it races the server boot and exits on ECONNREFUSED.
  for _ in {1..40}; do
    if lsof -tiTCP:3100 -sTCP:LISTEN >/dev/null 2>&1; then break; fi
    sleep 0.25
  done
  DINOZ_DEBUG="${DINOZ_DEBUG:-1}" DINOZ_WS_URL=ws://127.0.0.1:3100/ws DINOZ_SESSION_ID=llm npm -w @dinoz/agent-llm start &
  agent_pid=$!
else
  echo "GROQ_API_KEY is not set; starting human client only."
  echo "Put GROQ_API_KEY=... in .env (already auto-loaded) to enable the 🧠 LLM player."
fi

echo "Dinoz is ready at http://127.0.0.1:5173"
wait
