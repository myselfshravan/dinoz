import type { Action, ServerMessage, Snapshot } from '@dinoz/protocol';

export class GameSocketClient {
  private socket: WebSocket | undefined;

  constructor(
    private readonly onSnapshot: (snapshot: Snapshot) => void,
    private readonly onStatus: (status: string) => void,
  ) {}

  connect(sessionId?: string): void {
    const url = `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`;
    this.socket = new WebSocket(url);
    this.socket.addEventListener('open', () => {
      this.onStatus('Connected');
      this.sendRaw({ type: 'hello', role: 'human', ...(sessionId === undefined ? {} : { sessionId }) });
    });
    this.socket.addEventListener('message', (event) => this.handleMessage(event.data));
    this.socket.addEventListener('close', () => this.onStatus('Disconnected'));
    this.socket.addEventListener('error', () => this.onStatus('Connection error'));
  }

  sendAction(action: Action): void {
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
      this.onStatus('Received invalid server message');
      return;
    }
    if (message.type === 'welcome') this.onStatus(`Session ${message.sessionId}`);
    if (message.type === 'snapshot' || message.type === 'gameover') this.onSnapshot(message.snapshot);
    if (message.type === 'gameover') this.onStatus('Game over — reload to start again');
    if (message.type === 'error') this.onStatus(message.message);
  }
}
