/** Fixed-rate, server-authoritative driver for one single-seat game. */

import type { Action, ServerMessage, Snapshot } from '@dinoz/protocol';

import { DEFAULT_CONFIG, type Config } from '../core/Config.ts';
import { GameEngine } from '../core/GameEngine.ts';

export interface SessionConnection {
  send(data: string): void;
}

export interface GameSessionOptions {
  readonly seed?: number;
  readonly config?: Config;
  readonly autoStart?: boolean;
}

export class GameSession {
  readonly id: string;
  readonly engine: GameEngine;
  private readonly connections = new Set<SessionConnection>();
  private readonly tickRateHz: number;
  private latestAction: Action = { action: 'Idle' };
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(id: string, options: GameSessionOptions = {}) {
    this.id = id;
    const config = options.config ?? DEFAULT_CONFIG;
    this.engine = new GameEngine(config, options.seed ?? 1);
    this.tickRateHz = config.tickRateHz;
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

  onAction(action: Action): void {
    this.latestAction = action;
  }

  /** Advance one tick synchronously. Exposed for deterministic integration tests. */
  step(): Snapshot {
    // Re-submit the latest action every tick. A slow client never blocks this loop.
    this.engine.onInput(this.latestAction);
    this.engine.tick();
    const snapshot = this.engine.getSnapshot();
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
}
