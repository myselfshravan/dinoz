/**
 * Physics — pure functions that mutate world state for player jumping and
 * obstacle motion. No I/O, no randomness, no time. Deterministic.
 *
 * Jump model — committed duration, tick-discrete (classic Dino feel):
 *
 *   - Grounded + JumpShort → hop:   airborne for `shortJumpTicks` ticks.
 *   - Grounded + JumpLong  → float: airborne for `longJumpTicks` ticks.
 *   - While airborne, a JumpLong may EXTEND a short hop into a long float once
 *     (this is the human "hold to float longer"); other input is ignored and
 *     the committed jump plays out fully.
 *   - A jump only STARTS from the ground. Re-jumping needs a fresh jump action,
 *     NOT a held one: the session edge-triggers jumps (it applies a jump once
 *     and does not replay it), so a held key / repeated agent action can't make
 *     the player hover invincibly, yet each deliberate jump ALWAYS fires — even
 *     for a latency-limited agent that never sends Idle between obstacles.
 *
 * Why multi-tick jumps matter (playability + agents):
 *   An obstacle occupies the player's column for exactly one tick, so an
 *   N-tick jump yields an N-tick window in which the jump may be STARTED and
 *   still clear the obstacle. That window lets a human — and, crucially, an AI
 *   agent reacting to snapshots under latency — clear obstacles WITHOUT
 *   frame-perfect timing. One action = one safe jump.
 *
 * State: `airborneTicks` = airborne ticks REMAINING after the current one.
 *        `jumpKind` = which jump is currently in progress (for the extend rule).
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
  const short = Math.max(1, shortJumpTicks);
  const long = Math.max(short, longJumpTicks);
  const pressed = isJumpPressed(action);
  const isLong = action.action === 'JumpLong';

  // Airborne: play out the committed jump. A JumpLong can extend a short hop
  // into a long float once (human "hold to float"); everything else is ignored.
  if (player.airborneTicks > 0) {
    if (isLong && player.jumpKind === 'short') {
      player.jumpKind = 'long';
      const elapsed = short - player.airborneTicks; // ticks already spent
      player.airborneTicks = Math.max(player.airborneTicks, long - elapsed);
    }
    player.airborneTicks -= 1;
    player.y = 1;
    return;
  }

  // Grounded + a jump action: start a jump. (The session guarantees this action
  // is a fresh edge, not a replay, so holding can't auto-bounce.)
  if (pressed) {
    player.jumpKind = isLong ? 'long' : 'short';
    player.airborneTicks = (isLong ? long : short) - 1; // remaining AFTER this tick
    player.y = 1;
    return;
  }

  // Grounded, no jump: stay down.
  player.y = 0;
  player.jumpKind = 'none';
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
