import { createServer } from 'node:http';

import { DEFAULT_CONFIG } from './core/Config.ts';
import { SessionManager } from './session/SessionManager.ts';
import { createWebSocketServer } from './ws/wsServer.ts';

const port = Number(process.env.PORT ?? 3100);

// MODE is fixed at boot from the environment — this is the single source of
// truth for WHO may drive the game. There is no runtime toggle, so browser,
// server, and agent can never disagree about the current mode (that runtime
// negotiation was the source of the earlier session races).
//   DINOZ_MODE=human → the browser drives; agents are refused a seat.
//   DINOZ_MODE=llm   → the LLM agent drives; browsers are seated as spectators.
const mode = process.env.DINOZ_MODE === 'llm' ? 'llm' : 'human';

// One session for everyone. The LLM agent PLANS ahead over the visible horizon
// and a local executor fires that plan tick-by-tick (see agents/llm), so model
// latency is absorbed as planning slack — the game no longer has to be slowed for
// the AI. LLM mode therefore runs at the SAME full rate as a human by default
// (that "AI keeps up at human speed" is the point). `DINOZ_LLM_TICK_HZ` remains
// an optional override for experimenting with a slower clock.
const LLM_TICK_HZ = Number(process.env.DINOZ_LLM_TICK_HZ ?? DEFAULT_CONFIG.tickRateHz);
const config = mode === 'llm' ? { ...DEFAULT_CONFIG, tickRateHz: LLM_TICK_HZ } : DEFAULT_CONFIG;

const sessions = new SessionManager(() => config);
const ws = createWebSocketServer(sessions, mode);

const http = createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ service: 'dinoz-server', status: 'ok', mode }));
});

http.on('upgrade', (request, socket, head) => {
  if (request.url?.split('?')[0] !== '/ws') {
    socket.destroy();
    return;
  }
  ws.handleUpgrade(request, socket, head);
});

http.listen(port, () => {
  console.log(`[dinoz/server] listening on http://localhost:${port} (ws: /ws) — MODE=${mode}`);
});

function shutdown(): void {
  sessions.stopAll();
  ws.close();
  http.close();
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
