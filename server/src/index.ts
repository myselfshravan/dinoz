import { createServer } from 'node:http';

import { DEFAULT_CONFIG } from './core/Config.ts';
import { SessionManager } from './session/SessionManager.ts';
import { createWebSocketServer } from './ws/wsServer.ts';

const port = Number(process.env.PORT ?? 3100);

// Difficulty policy (composition root): sessions whose id ends in ':slow' — or
// the well-known 'llm' session — tick slower so a high-latency actor (e.g. a
// remote model taking ~1s per decision) has time to react. The server stays
// agnostic of WHO plays; it only maps a session id to a difficulty Config.
const SLOW_TICK_HZ = 30;
const sessions = new SessionManager((id) =>
  id === 'llm' || id.endsWith(':slow')
    ? { ...DEFAULT_CONFIG, tickRateHz: SLOW_TICK_HZ }
    : undefined,
);
const ws = createWebSocketServer(sessions);

const http = createServer((_request, response) => {
  response.writeHead(200, { 'content-type': 'application/json' });
  response.end(JSON.stringify({ service: 'dinoz-server', status: 'ok' }));
});

http.on('upgrade', (request, socket, head) => {
  if (request.url?.split('?')[0] !== '/ws') {
    socket.destroy();
    return;
  }
  ws.handleUpgrade(request, socket, head);
});

http.listen(port, () => {
  console.log(`[dinoz/server] listening on http://localhost:${port} (ws: /ws)`);
});

function shutdown(): void {
  sessions.stopAll();
  ws.close();
  http.close();
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
