/**
 * Internal engine state types. These are NEVER sent over the wire — the wire
 * gets an immutable Snapshot projection (see GameEngine.getSnapshot). Keeping
 * internal state separate from the protocol is what lets the protocol stay
 * stable while the implementation evolves.
 */

import type { ObstacleType } from '@dinoz/protocol';

/** The player. x is fixed (Config.playerX); only y and jump state change. */
export interface Player {
  /** 0 = ground, 1 = airborne. */
  y: number;
  /**
   * Remaining ticks the player will stay airborne, including this tick.
   * 0 means grounded. JumpShort sets this to 1, JumpLong to 2; it decrements
   * each tick until the player lands.
   */
  airborneTicks: number;
}

/**
 * A single 1x1 obstacle cell. A "group" is simply several cells spawned at the
 * same time at adjacent x positions. Each cell is independent for collision and
 * scoring — a wider group therefore yields more score when fully passed, which
 * doubles as a natural risk/reward knob.
 */
export interface Obstacle {
  readonly id: number;
  x: number;
  /** 0 = ground, 1 = airborne. Derivable from type today, but stored for clarity/future types. */
  y: number;
  readonly type: ObstacleType;
  /** Has this cell already been counted toward the score? (prevents double counting) */
  scored: boolean;
}

/** Complete mutable engine state for one tick. */
export interface WorldState {
  tick: number;
  player: Player;
  obstacles: Obstacle[];
  score: number;
  gameOver: boolean;
  /** Monotonic id source for newly spawned obstacles. */
  nextObstacleId: number;
}
