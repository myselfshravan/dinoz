import type { Action, ServerMessage, Snapshot } from '@dinoz/protocol';

export interface ConnectOptions {
  /** Join a specific shared session (so a human can spectate the LLM agent). */
  readonly sessionId?: string;
  /** Observe only — never drive the seat. Used while watching the LLM play. */
  readonly spectator?: boolean;
}

export interface GameSocketHandlers {
  /** A new authoritative snapshot arrived (with the wall-clock time it did). */
  onSnapshot: (snapshot: Snapshot, receivedAtMs: number) => void;
  /** Human-readable connection/status text for the HUD. */
  onStatus: (status: string) => void;
  /** The server told us its tick rate — used for smooth interpolation. */
  onWelcome?: (tickRateHz: number) => void;
  /** Another actor (e.g. the LLM agent) acted; `meta` is its opaque trace. */
  onPeerAction?: (action: Action, meta: unknown) => void;
}

/**
 * Thin transport. Serializes actions, deserializes snapshots, forwards them.
 * It contains no game logic and no LLM knowledge — `peerAction.meta` is opaque
 * and passed straight to the handler. `connect()` can be called again to change
 * seat/spectator role or to restart.
 */
export class GameSocketClient {
  private socket: WebSocket | undefined;
  private readonly debug = import.meta.env.DEV;

  constructor(private readonly handlers: GameSocketHandlers) {}

  connect(options: ConnectOptions = {}): void {
    // Close any prior socket before reconnecting with a new role.
    this.socket?.close();

    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    const socket = new WebSocket(url);
    this.socket = socket;

    socket.addEventListener('open', () => {
      this.handlers.onStatus('Connected');
      this.sendRaw({
        type: 'hello',
        role: 'human',
        ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
        ...(options.spectator ? { spectator: true } : {}),
      });
    });
    socket.addEventListener('message', (event) => this.handleMessage(event.data));
    socket.addEventListener('close', () => this.handlers.onStatus('Disconnected'));
    socket.addEventListener('error', () => this.handlers.onStatus('Connection error'));
  }

  sendAction(action: Action): void {
    this.log('action-sent', { action: action.action });
    this.sendRaw({ type: 'action', action });
  }

  private sendRaw(message: unknown): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  private handleMessage(data: unknown): void {
    if (typeof data !== 'string') return;
    let message: ServerMessage;
    try {
      message = JSON.parse(data) as ServerMessage;
    } catch {
      this.handlers.onStatus('Received invalid server message');
      return;
    }

    switch (message.type) {
      case 'welcome':
        this.handlers.onStatus(`Session ${message.sessionId}`);
        this.handlers.onWelcome?.(message.tickRateHz);
        break;
      case 'snapshot':
      case 'gameover':
        this.handlers.onSnapshot(message.snapshot, performance.now());
        if (message.type === 'gameover') this.handlers.onStatus('Game over — press R to restart');
        break;
      case 'peerAction':
        this.handlers.onPeerAction?.(message.action, message.meta);
        break;
      case 'error':
        this.handlers.onStatus(message.message);
        break;
    }
  }

  private log(event: string, data: Record<string, unknown>): void {
    if (this.debug) console.debug(`[dinoz/client] ${event}`, { at: Date.now(), ...data });
  }
}
