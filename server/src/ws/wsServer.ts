import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

import { WebSocketServer, WebSocket, type RawData } from 'ws';
import type { GameMode, Seat } from '@dinoz/protocol';

import { SessionManager } from '../session/SessionManager.ts';
import type { GameSession } from '../session/GameSession.ts';
import type { SessionConnection } from '../session/GameSession.ts';
import { parseClientMessage } from './protocol.ts';
import { seatFor } from './seating.ts';

export interface DinozWebSocketServer {
  handleUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void;
  close(): void;
}

/** The one game everyone shares on a given server (mode is fixed at boot). */
const CANONICAL_SESSION_ID = 'game';

/**
 * Create the WS endpoint. The server's `mode` is fixed at boot and decides who
 * may DRIVE the single game:
 *   - mode 'human' → connections with role 'human' drive; anything else spectates.
 *   - mode 'llm'   → connections with role 'agent' drive; browsers spectate.
 * Seating is therefore deterministic and conflict-free — a connection can never
 * "steal" the seat by racing, because the seat is a pure function of (mode, role).
 */
export function createWebSocketServer(manager: SessionManager, mode: GameMode): DinozWebSocketServer {
  const server = new WebSocketServer({ noServer: true });
  server.on('connection', (socket) => {
    let connection: SessionConnection | undefined;
    let session: GameSession | undefined;
    let detach: (() => void) | undefined;
    let seat: Seat = 'spectator';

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
        // Seat is decided purely by (server mode, connection role). The client's
        // `spectator` flag can only DEMOTE to spectator, never claim the driver seat.
        const role = parsed.message.role ?? (mode === 'llm' ? 'agent' : 'human');
        seat = seatFor(mode, role, parsed.message.spectator === true);

        // Everyone shares ONE canonical session per server (the mode is fixed at
        // boot, so there is exactly one game). We ignore any client-requested id
        // so a driver and a spectator can never land in different sessions.
        session = manager.getOrCreate(CANONICAL_SESSION_ID);
        connection = { send: (data) => socket.readyState === WebSocket.OPEN && socket.send(data) };
        detach = () => session?.detach(connection!);
        session.attach(connection, { spectator: seat === 'spectator', mode });
        return;
      }
      if (connection === undefined) {
        socket.send(JSON.stringify({ type: 'error', message: 'Send hello before actions.' }));
        return;
      }
      // Only the driver's actions move the game. Spectators are silently ignored.
      if (seat !== 'driver') return;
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
