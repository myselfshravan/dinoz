import WebSocket from 'ws';

import type { ServerMessage, Snapshot } from '@dinoz/protocol';

import { GroqPolicy } from './GroqPolicy.ts';

/**
 * Independent LLM agent client. Groq requests run asynchronously and never block
 * the server's tick loop: newer snapshots replace stale pending work, so model
 * latency becomes part of the challenge rather than a stall.
 *
 * Every decision is logged with its full prompt/response trace so you can SEE
 * exactly what the model was asked and how it answered.
 */
export class LlmAgent {
  private socket: WebSocket | undefined;
  private readonly policy: GroqPolicy;
  private readonly url: string;
  private readonly sessionId: string | undefined;
  private pendingSnapshot: Snapshot | undefined;
  private deciding = false;
  private connectAttempts = 0;
  private intentionalClose = false;
  private readonly maxConnectAttempts = 40; // ~20s of retries covers server boot

  constructor(apiKey: string, url = process.env.DINOZ_WS_URL ?? 'ws://127.0.0.1:3100/ws', sessionId = process.env.DINOZ_SESSION_ID) {
    this.policy = new GroqPolicy(apiKey);
    this.url = url;
    this.sessionId = sessionId;
    this.connect();
  }

  /** (Re)open the socket, retrying while the server is still coming up. */
  private connect(): void {
    const socket = new WebSocket(this.url);
    this.socket = socket;
    socket.on('open', () => {
      this.connectAttempts = 0;
      console.log(`[dinoz/llm] connected to ${this.url} (session=${this.sessionId ?? 'auto'})`);
      this.join();
    });
    socket.on('message', (data) => this.onMessage(data.toString()));
    socket.on('error', (error) => console.error(`[dinoz/llm] socket error: ${error.message}`));
    socket.on('close', () => {
      // A close we asked for (game over) is final — no auto-restart.
      if (this.intentionalClose) {
        console.log('[dinoz/llm] disconnected');
        return;
      }
      // Otherwise retry a bounded number of times (handles the server-boot race).
      if (this.connectAttempts < this.maxConnectAttempts) {
        this.connectAttempts += 1;
        setTimeout(() => this.connect(), 500);
      } else {
        console.log('[dinoz/llm] could not connect (giving up)');
      }
    });
  }

  private join(): void {
    this.send({ type: 'hello', role: 'agent', ...(this.sessionId === undefined ? {} : { sessionId: this.sessionId }) });
  }

  private onMessage(data: string): void {
    let message: ServerMessage;
    try {
      message = JSON.parse(data) as ServerMessage;
    } catch {
      return;
    }
    if (message.type === 'snapshot') this.enqueue(message.snapshot);
    if (message.type === 'gameover') {
      console.log(`[dinoz/llm] game over — final score ${message.snapshot.score}`);
      this.intentionalClose = true;
      this.socket?.close();
    }
    if (message.type === 'error') console.error(`[dinoz/llm] server error: ${message.message}`);
  }

  private enqueue(snapshot: Snapshot): void {
    this.pendingSnapshot = snapshot;
    if (!this.deciding) void this.decideLatest();
  }

  private async decideLatest(): Promise<void> {
    this.deciding = true;
    try {
      while (this.pendingSnapshot !== undefined) {
        const snapshot = this.pendingSnapshot;
        this.pendingSnapshot = undefined;
        try {
          const trace = await this.policy.decideWithTrace(snapshot);
          console.log(
            `[dinoz/llm] tick=${snapshot.tick} obstacles=${JSON.stringify(snapshot.obstacles.map((o) => o.x))} ` +
              `→ model(${trace.model}, ${trace.latencyMs}ms) raw="${trace.rawResponse.trim()}" action=${trace.action.action}`,
          );
          // Attach the full trace as opaque `meta` so a spectating browser can
          // visualize what the model saw and answered. The server never reads it.
          this.send({
            type: 'action',
            action: trace.action,
            meta: {
              kind: 'llm',
              model: trace.model,
              latencyMs: trace.latencyMs,
              userPrompt: trace.userPrompt,
              rawResponse: trace.rawResponse,
              systemPrompt: trace.systemPrompt,
              tick: snapshot.tick,
            },
          });
        } catch (error) {
          console.error(`[dinoz/llm] decision failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    } finally {
      this.deciding = false;
    }
  }

  private send(message: unknown): void {
    if (this.socket?.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }
}
