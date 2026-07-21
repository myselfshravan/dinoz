/**
 * Physics — pure functions that mutate world state for player jumping and
 * obstacle motion. No I/O, no randomness, no time. Deterministic.
 *
 * Jump model — committed duration, tick-discrete (classic Dino feel):
 *
 *   - Grounded + JumpShort → hop:   airborne for `shortJumpTicks` ticks.
 *   - Grounded + JumpLong  → float: airborne for `longJumpTicks` ticks.
 *   - While airborne, input is IGNORED — the committed jump plays out fully.
 *   - After landing you must RELEASE (send Idle / non-jump) before jumping
 *     again, so a held key floats ONCE rather than auto-bouncing.
 *
 * Why multi-tick jumps matter (playability + agents):
 *   An obstacle occupies the player's column for exactly one tick, so an
 *   N-tick jump yields an N-tick window in which the jump may be STARTED and
 *   still clear the obstacle. That window is what lets a human — and, crucially,
 *   an AI agent reacting to snapshots under latency — clear obstacles WITHOUT
 *   frame-perfect timing. One action = one safe jump.
 *
 * Serves every actor identically:
 *   - Human: client maps a quick tap → JumpShort, a longer hold → JumpLong.
 *   - Agent: emits JumpShort / JumpLong directly; one action = one full jump.
 *
 * State: `airborneTicks` = airborne ticks REMAINING after the current one.
 *        `awaitingRelease` = a jump is in progress / not yet released.
 */

import type { Action } from '@dinoz/protocol';
import type { Player, WorldState } from './types.ts';

/** True when the action represents the jump button (either variant). */
function isJumpPressed(action: Action): boolean {
  return action.action === 'JumpShort' || action.action === 'JumpLong';
}

/**
 * Resolve the player's vertical state for this tick from the chosen action.
 * `shortJumpTicks` / `longJumpTicks` are the airborne durations of each jump.
 */
export function applyJump(
  player: Player,
  action: Action,
  shortJumpTicks: number,
  longJumpTicks: number,
): void {
  const pressed = isJumpPressed(action);

  // Airborne: play out the committed jump; ignore all input.
  if (player.airborneTicks > 0) {
    player.airborneTicks -= 1;
    player.y = 1;
    return;
  }

  // Grounded and a fresh (post-release) jump press: start a jump.
  if (pressed && !player.awaitingRelease) {
    const total = action.action === 'JumpLong'
      ? Math.max(1, longJumpTicks)
      : Math.max(1, shortJumpTicks);
    player.y = 1;
    player.airborneTicks = total - 1; // ticks remaining AFTER this one
    player.awaitingRelease = true;
    return;
  }

  // On the ground and not starting a jump: land / stay down.
  player.y = 0;
  if (!pressed) player.awaitingRelease = false; // released → may jump again
}

/** Move every obstacle one unit to the left. The dino never moves. */
export function moveObstacles(world: WorldState): void {
  for (const o of world.obstacles) {
    o.x -= 1;
  }
}

/** Drop obstacles that have moved off the left edge so the array stays bounded. */
export function cullObstacles(world: WorldState, cullBelowX: number): void {
  world.obstacles = world.obstacles.filter((o) => o.x >= cullBelowX);
}
