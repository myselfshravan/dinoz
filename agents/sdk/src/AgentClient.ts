import WebSocket from 'ws';

import type { Action, ServerMessage, Snapshot } from '@dinoz/protocol';
import type { Policy } from './Policy.ts';
import { AgentPlayer } from './AgentPlayer.ts';

export interface AgentClientOptions {
  readonly url?: string;
  readonly sessionId?: string;
  /** Called on every snapshot (for logging / metrics). */
  readonly onSnapshot?: (snapshot: Snapshot) => void;
  /** Called once the game ends, with the final snapshot. */
  readonly onGameOver?: (snapshot: Snapshot) => void;
}

/**
 * AgentClient — connects a Policy to a running game over the SAME WebSocket
 * protocol a browser uses. The server cannot tell this apart from a human.
 *
 * On each snapshot it feeds the AgentPlayer, then sends the player's current
 * action. Because AgentPlayer never blocks, a slow policy simply keeps replaying
 * its last decision — latency becomes difficulty, never a stall.
 *
 * This is the reference SDK: a Python/Rust/other-language agent re-implements
 * the same three messages (hello / action in, snapshot / gameover out) and
 * needs zero changes on the server.
 */
export class AgentClient {
  private readonly socket: WebSocket;
  private readonly player: AgentPlayer;

  constructor(
    private readonly policy: Policy,
    private readonly options: AgentClientOptions = {},
  ) {
    const url = options.url ?? process.env.DINOZ_WS_URL ?? 'ws://127.0.0.1:3100/ws';
    this.player = new AgentPlayer(policy, (action) => this.send({ type: 'action', action }));
    this.socket = new WebSocket(url);
    this.socket.on('open', () => this.onOpen());
    this.socket.on('message', (data) => this.onMessage(data.toString()));
    this.socket.on('error', (err) => console.error(`[${policy.name}] socket error:`, err.message));
    this.socket.on('close', () => console.log(`[${policy.name}] disconnected`));
  }

  private onOpen(): void {
    const { sessionId } = this.options;
    this.send({ type: 'hello', role: 'agent', ...(sessionId === undefined ? {} : { sessionId }) });
    console.log(`[${this.policy.name}] connected, playing…`);
  }

  private onMessage(raw: string): void {
    let message: ServerMessage;
    try {
      message = JSON.parse(raw) as ServerMessage;
    } catch {
      return;
    }

    switch (message.type) {
      case 'snapshot':
        this.options.onSnapshot?.(message.snapshot);
        this.player.observe(message.snapshot);
        // Replay the current decision every tick (latest-action contract).
        this.send({ type: 'action', action: this.player.currentAction });
        break;
      case 'gameover':
        this.options.onGameOver?.(message.snapshot);
        console.log(`[${this.policy.name}] game over — score ${message.snapshot.score}`);
        this.socket.close();
        break;
      case 'error':
        console.error(`[${this.policy.name}] server error: ${message.message}`);
        break;
    }
  }

  private send(message: { type: 'hello'; role: 'agent'; sessionId?: string } | { type: 'action'; action: Action }): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }

  close(): void {
    this.socket.close();
  }
}
