import { createServer } from 'node:http';

import { SessionManager } from './session/SessionManager.ts';
import { createWebSocketServer } from './ws/wsServer.ts';

const port = Number(process.env.PORT ?? 3100);
const sessions = new SessionManager();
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
