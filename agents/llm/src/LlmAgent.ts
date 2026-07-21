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
  private readonly socket: WebSocket;
  private readonly policy: GroqPolicy;
  private readonly sessionId: string | undefined;
  private pendingSnapshot: Snapshot | undefined;
  private deciding = false;

  constructor(apiKey: string, url = process.env.DINOZ_WS_URL ?? 'ws://127.0.0.1:3100/ws', sessionId = process.env.DINOZ_SESSION_ID) {
    this.policy = new GroqPolicy(apiKey);
    this.sessionId = sessionId;
    this.socket = new WebSocket(url);
    this.socket.on('open', () => {
      console.log(`[dinoz/llm] connected to ${url} (session=${sessionId ?? 'auto'})`);
      this.join();
    });
    this.socket.on('message', (data) => this.onMessage(data.toString()));
    this.socket.on('error', (error) => console.error(`[dinoz/llm] socket error: ${error.message}`));
    this.socket.on('close', () => console.log('[dinoz/llm] disconnected'));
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
      this.socket.close();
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
    if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message));
  }
}
