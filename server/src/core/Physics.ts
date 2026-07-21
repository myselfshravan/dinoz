/**
 * Physics — pure functions that mutate world state for player jumping and
 * obstacle motion. No I/O, no randomness, no time. Deterministic.
 *
 * These are intentionally tiny, single-purpose functions composed by the engine.
 */

import type { Action } from '@dinoz/protocol';
import type { Player, WorldState } from './types.ts';

/**
 * Resolve the player's vertical state for this tick given the chosen action.
 *
 * Rules (locked):
 *   - grounded + JumpShort => airborne exactly 1 tick
 *   - grounded + JumpLong   => airborne exactly 2 ticks
 *   - airborne + any action => ignored; the current jump completes
 *
 * Semantics of `airborneTicks` (counted including the current tick):
 *   JumpShort sets airborneTicks = 1  → y=1 this tick, land next tick
 *   JumpLong   sets airborneTicks = 2  → y=1 for two ticks, then land
 * Each tick we decrement; when it reaches 0 the player is on the ground (y=0).
 */
export function applyJump(player: Player, action: Action): void {
  if (player.airborneTicks > 0) {
    // Still airborne from a previous tick: finish the jump, ignore the action.
    player.airborneTicks -= 1;
    player.y = player.airborneTicks > 0 ? 1 : 0;
    return;
  }

  // Grounded: a jump action initiates a new jump.
  switch (action.action) {
    case 'JumpShort':
      player.airborneTicks = 1;
      player.y = 1;
      break;
    case 'JumpLong':
      player.airborneTicks = 2;
      player.y = 1;
      break;
    case 'Idle':
    default:
      player.airborneTicks = 0;
      player.y = 0;
      break;
  }
}

/** Move every obstacle one unit to the left. The dino never moves. */
export function moveObstacles(world: WorldState): void {
  for (const o of world.obstacles) {
    o.x -= 1;
  }
}
