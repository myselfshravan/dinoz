#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$project_root"

cleanup() {
  kill "${server_pid:-}" "${client_pid:-}" "${agent_pid:-}" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

DINOZ_DEBUG="${DINOZ_DEBUG:-1}" PORT=3100 npm -w @dinoz/server start &
server_pid=$!
npm -w @dinoz/client run dev -- --host 127.0.0.1 &
client_pid=$!

if [[ -n "${GROQ_API_KEY:-}" ]]; then
  DINOZ_WS_URL=ws://127.0.0.1:3100/ws npm -w @dinoz/agent-llm start &
  agent_pid=$!
else
  echo "GROQ_API_KEY is not set; starting human client only."
  echo "To enable the autonomous LLM player: export GROQ_API_KEY=... && ./scripts/start.sh"
fi

echo "Dinoz is ready at http://127.0.0.1:5173"
wait
