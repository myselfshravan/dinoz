import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

import { WebSocketServer, WebSocket, type RawData } from 'ws';

import { SessionManager } from '../session/SessionManager.ts';
import type { GameSession } from '../session/GameSession.ts';
import type { SessionConnection } from '../session/GameSession.ts';
import { parseClientMessage } from './protocol.ts';

export interface DinozWebSocketServer {
  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void;
  close(): void;
}

/** Create the WS endpoint. A connection joins a session only after `hello`. */
export function createWebSocketServer(manager: SessionManager): DinozWebSocketServer {
  const server = new WebSocketServer({ noServer: true });
  server.on('connection', (socket) => {
    let connection: SessionConnection | undefined;
    let session: GameSession | undefined;
    let detach: (() => void) | undefined;
    let spectator = false;

    socket.on('message', (data: RawData) => {
      const parsed = parseClientMessage(data.toString());
      if (!parsed.ok) {
        socket.send(JSON.stringify({ type: 'error', message: parsed.error }));
        return;
      }
      if (parsed.message.type === 'hello') {
        if (connection !== undefined) {
          socket.send(JSON.stringify({ type: 'error', message: 'Already joined a session.' }));
          return;
        }
        spectator = parsed.message.spectator === true;
        session = manager.getOrCreate(parsed.message.sessionId);
        connection = { send: (data) => socket.readyState === WebSocket.OPEN && socket.send(data) };
        detach = () => session?.detach(connection!);
        session.attach(connection, { spectator });
        return;
      }
      if (connection === undefined) {
        socket.send(JSON.stringify({ type: 'error', message: 'Send hello before actions.' }));
        return;
      }
      // Spectators observe only — their actions never drive the seat.
      if (spectator) return;
      // The session owns latest-action replay; transport only forwards input.
      // `meta` is opaque and relayed to peers; `from` prevents echo to the sender.
      session!.onAction(parsed.message.action, { meta: parsed.message.meta, from: connection });
    });
    socket.on('close', () => detach?.());
  });

  return {
    handleUpgrade(request, socket, head) {
      server.handleUpgrade(request, socket, head, (ws) => server.emit('connection', ws, request));
    },
    close() {
      server.close();
    },
  };
}
