/** Fixed-rate, server-authoritative driver for one single-seat game. */

import type { Action, GameMode, ServerMessage, Snapshot } from '@dinoz/protocol';

import { DEFAULT_CONFIG, type Config } from '../core/Config.ts';
import { GameEngine } from '../core/GameEngine.ts';

export interface SessionConnection {
  send(data: string): void;
}

export interface AttachOptions {
  /** A spectator only observes — it never drives the seat nor keeps games alive. */
  readonly spectator?: boolean;
  /** The server's fixed mode, echoed to the client in the welcome message. */
  readonly mode?: GameMode;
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
  /** Start ticking immediately in the constructor (default true). */
  readonly autoStart?: boolean;
  /**
   * Whether attach()/detach() drive the game lifecycle (start a fresh game when
   * a driver joins). Defaults to `autoStart`. The SessionManager sets this true
   * while keeping autoStart false, so a session waits idle for its first driver
   * but then plays. Tests leave both false and call step() by hand.
   */
  readonly manageLifecycle?: boolean;
  readonly debug?: boolean;
}

/**
 * One single-seat game. Lifecycle is event-driven (no timers beyond the tick
 * loop): a driver joining an idle/finished game starts a fresh one; on
 * game-over the loop stops and the game waits for a driver to (re)join — a human
 * presses R (reconnect), an LLM agent reconnects — which resets it. Spectators
 * observe without driving or keeping the game alive.
 */
export class GameSession {
  readonly id: string;
  readonly engine: GameEngine;
  private readonly config: Config;
  private readonly connections = new Set<SessionConnection>();
  private readonly drivers = new Set<SessionConnection>();
  private readonly tickRateHz: number;
  private readonly baseSeed: number;
  /** When false (tests), attach()/detach() won't auto-start/stop the tick loop. */
  private readonly autoManage: boolean;
  private gameIndex = 0;
  /**
   * The action to apply on the NEXT tick. Jumps are edge-triggered: a received
   * action is applied once, then this reverts to Idle. So a held key or a
   * repeated agent action can't make the player hover — but every deliberate
   * jump fires. (The engine still ignores input while airborne.)
   */
  private pendingAction: Action = { action: 'Idle' };
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly debug: boolean;

  constructor(id: string, options: GameSessionOptions = {}) {
    this.id = id;
    this.config = options.config ?? DEFAULT_CONFIG;
    this.baseSeed = options.seed ?? 1;
    this.engine = new GameEngine(this.config, this.baseSeed);
    this.tickRateHz = this.config.tickRateHz;
    const autoStart = options.autoStart ?? true;
    this.autoManage = options.manageLifecycle ?? autoStart;
    this.debug = options.debug ?? process.env.DINOZ_DEBUG === '1';
    if (autoStart) this.start();
  }

  attach(connection: SessionConnection, options: AttachOptions = {}): void {
    this.connections.add(connection);
    if (options.spectator !== true) this.drivers.add(connection);

    this.send(connection, {
      type: 'welcome',
      sessionId: this.id,
      tickRateHz: this.tickRateHz,
      mode: options.mode ?? 'human',
      seat: options.spectator === true ? 'spectator' : 'driver',
    });

    // A driver joining a finished/idle game starts a fresh one so they always
    // arrive to a live game (this is also how "R to restart" reconnect works).
    // Skipped in manual/test mode so unit tests never spawn a live interval.
    if (this.autoManage && options.spectator !== true && (this.engine.isGameOver || this.timer === undefined)) {
      this.restart();
    } else {
      this.send(connection, { type: 'snapshot', snapshot: this.engine.getSnapshot() });
    }
  }

  detach(connection: SessionConnection): void {
    this.connections.delete(connection);
    this.drivers.delete(connection);
  }

  onAction(action: Action, options: SubmitOptions = {}): void {
    this.pendingAction = action;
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
    // Apply the pending action once (edge-triggered), then rest at Idle so a
    // stale action never re-fires. A slow client never blocks this loop.
    const applied = this.pendingAction;
    this.engine.onInput(applied);
    this.pendingAction = { action: 'Idle' };
    this.engine.tick();
    const snapshot = this.engine.getSnapshot();
    this.log('tick', { appliedAction: applied.action, tick: snapshot.tick, playerY: snapshot.player.y, score: snapshot.score });
    this.broadcast(snapshot.gameOver ? { type: 'gameover', snapshot } : { type: 'snapshot', snapshot });
    if (snapshot.gameOver) this.stop();
    return snapshot;
  }

  /** Reset to a fresh game and start ticking immediately. */
  restart(): void {
    this.gameIndex += 1;
    this.pendingAction = { action: 'Idle' };
    // Vary the seed each game so runs differ, but stay reproducible from baseSeed.
    this.engine.reset(this.baseSeed + this.gameIndex);
    this.broadcast({ type: 'snapshot', snapshot: this.engine.getSnapshot() });
    this.start();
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
