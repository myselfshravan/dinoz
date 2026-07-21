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
   * How many ticks the player has been airborne in the current jump (0 when
   * grounded). While the jump key stays held and this is below the configured
   * cap, it grows and the player keeps floating — this is the "hold to float"
   * mechanic. Releasing brings the player down on the next tick.
   */
  airborneTicks: number;
  /**
   * True once a jump has started and the key has NOT yet been released. Prevents
   * auto-hopping while the key is held down: you must release before you can
   * jump again.
   */
  awaitingRelease: boolean;
}

/**
 * A single 1x1 obstacle cell. A "group" is simply several cells spawned at the
 * same time at adjacent x positions. Each cell is independent for collision and
 * scoring — a wider group therefore yields more score when fully passed, which
 * doubles as a natural risk/reward knob and is what a long (held) jump clears.
 */
export interface Obstacle {
  readonly id: number;
  x: number;
  /** Ground obstacle: always y = 0. Stored for symmetry with the player. */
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
