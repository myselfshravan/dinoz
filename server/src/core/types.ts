/**
 * Internal engine state types. These are NEVER sent over the wire — the wire
 * gets an immutable Snapshot projection (see GameEngine.getSnapshot). Keeping
 * internal state separate from the protocol is what lets the protocol stay
 * stable while the implementation evolves.
 */

import type { ObstacleType } from '@dinoz/protocol';

/** Which jump (if any) is currently in progress. */
export type JumpKind = 'none' | 'short' | 'long';

/** The player. x is fixed (Config.playerX); only y and jump state change. */
export interface Player {
  /** 0 = ground, 1 = airborne. */
  y: number;
  /**
   * Airborne ticks REMAINING after the current one (0 when grounded). Set when a
   * jump starts to the jump's duration; decrements each tick until the player
   * lands. A long jump can extend a short hop in progress (see applyJump).
   */
  airborneTicks: number;
  /** The jump currently in progress, used to allow a one-time short→long extend. */
  jumpKind: JumpKind;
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
