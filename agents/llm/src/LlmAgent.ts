import WebSocket from 'ws';

import type { Action, ServerMessage, Snapshot } from '@dinoz/protocol';

import { GroqPolicy } from './GroqPolicy.ts';

/**
 * Independent agent client: Groq requests run asynchronously and never block
 * WebSocket processing or the server's tick loop. New snapshots replace stale
 * pending work, naturally making model latency part of the challenge.
 */
export class LlmAgent {
  private readonly socket: WebSocket;
  private readonly policy: GroqPolicy;
  private pendingSnapshot: Snapshot | undefined;
  private deciding = false;

  constructor(apiKey: string, url = process.env.DINOZ_WS_URL ?? 'ws://127.0.0.1:3100/ws', sessionId = process.env.DINOZ_SESSION_ID) {
    this.policy = new GroqPolicy(apiKey);
    this.socket = new WebSocket(url);
    this.socket.on('open', () => this.send({ type: 'hello', role: 'agent', ...(sessionId === undefined ? {} : { sessionId }) }));
    this.socket.on('message', (data) => this.onMessage(data.toString()));
    this.socket.on('error', (error) => console.error(`LLM agent socket error: ${error.message}`));
  }

  private onMessage(data: string): void {
    let message: ServerMessage;
    try { message = JSON.parse(data) as ServerMessage; } catch { return; }
    if (message.type === 'snapshot') this.enqueue(message.snapshot);
    if (message.type === 'gameover') this.socket.close();
    if (message.type === 'error') console.error(`Server error: ${message.message}`);
  }

  private enqueue(snapshot: Snapshot): void {
    this.pendingSnapshot = snapshot;
    if (!this.deciding) void this.decideLatest();
  }

  private async decideLatest(): Promise<void> {
    this.deciding = true;
    while (this.pendingSnapshot !== undefined) {
      const snapshot = this.pendingSnapshot;
      this.pendingSnapshot = undefined;
      try {
        const action = await this.policy.decide(snapshot);
        this.send({ type: 'action', action });
        this.releaseJump(action);
      } catch (error) {
        console.error(`Groq decision failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    this.deciding = false;
  }

  private releaseJump(action: Action): void {
    if (action.action === 'Idle') return;
    setTimeout(() => this.send({ type: 'action', action: { action: 'Idle' } }), 80);
  }

  private send(message: unknown): void {
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }
}
