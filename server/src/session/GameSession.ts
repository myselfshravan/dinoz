/** Fixed-rate, server-authoritative driver for one single-seat game. */

import type { Action, ServerMessage, Snapshot } from '@dinoz/protocol';

import { DEFAULT_CONFIG, type Config } from '../core/Config.ts';
import { GameEngine } from '../core/GameEngine.ts';

export interface SessionConnection {
  send(data: string): void;
}

export interface SubmitOptions {
  /** Opaque, actor-authored context relayed to other peers (never inspected). */
  readonly meta?: unknown;
  /** The connection that produced this action; it won't receive the relay. */
  readonly from?: SessionConnection;
}

export interface GameSessionOptions {
  readonly seed?: number;
  readonly config?: Config;
  readonly autoStart?: boolean;
  readonly debug?: boolean;
}

export class GameSession {
  readonly id: string;
  readonly engine: GameEngine;
  private readonly connections = new Set<SessionConnection>();
  private readonly tickRateHz: number;
  private latestAction: Action = { action: 'Idle' };
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly debug: boolean;

  constructor(id: string, options: GameSessionOptions = {}) {
    this.id = id;
    const config = options.config ?? DEFAULT_CONFIG;
    this.engine = new GameEngine(config, options.seed ?? 1);
    this.tickRateHz = config.tickRateHz;
    this.debug = options.debug ?? process.env.DINOZ_DEBUG === '1';
    if (options.autoStart ?? true) this.start();
  }

  attach(connection: SessionConnection): void {
    this.connections.add(connection);
    this.send(connection, { type: 'welcome', sessionId: this.id, tickRateHz: this.tickRateHz });
    this.send(connection, { type: 'snapshot', snapshot: this.engine.getSnapshot() });
  }

  detach(connection: SessionConnection): void {
    this.connections.delete(connection);
  }

  onAction(action: Action, options: SubmitOptions = {}): void {
    this.latestAction = action;
    this.log('action-received', { action: action.action, clientTimestamp: action.clientTimestamp });

    // Relay the driving actor's action + opaque meta to spectators so they can
    // visualize who is playing (e.g. an LLM's prompt/response). The server never
    // reads `meta`; it is forwarded verbatim.
    this.relayPeerAction(action, options);
  }

  private relayPeerAction(action: Action, options: SubmitOptions): void {
    const message: ServerMessage = {
      type: 'peerAction',
      action,
      ...(options.meta === undefined ? {} : { meta: options.meta }),
    };
    for (const connection of this.connections) {
      if (connection !== options.from) this.send(connection, message);
    }
  }

  /** Advance one tick synchronously. Exposed for deterministic integration tests. */
  step(): Snapshot {
    // Re-submit the latest action every tick. A slow client never blocks this loop.
    this.engine.onInput(this.latestAction);
    this.engine.tick();
    const snapshot = this.engine.getSnapshot();
    this.log('tick', { appliedAction: this.latestAction.action, tick: snapshot.tick, playerY: snapshot.player.y, score: snapshot.score });
    this.broadcast(snapshot.gameOver ? { type: 'gameover', snapshot } : { type: 'snapshot', snapshot });
    if (snapshot.gameOver) this.stop();
    return snapshot;
  }

  start(): void {
    if (this.timer !== undefined || this.engine.isGameOver) return;
    this.timer = setInterval(() => this.step(), 1000 / this.tickRateHz);
  }

  stop(): void {
    if (this.timer === undefined) return;
    clearInterval(this.timer);
    this.timer = undefined;
  }

  private broadcast(message: ServerMessage): void {
    for (const connection of this.connections) this.send(connection, message);
  }

  private send(connection: SessionConnection, message: ServerMessage): void {
    connection.send(JSON.stringify(message));
  }

  private log(event: string, data: Record<string, unknown>): void {
    if (this.debug) console.debug(`[dinoz/server] ${event}`, { at: Date.now(), sessionId: this.id, ...data });
  }
}
