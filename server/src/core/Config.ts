/**
 * Config — the single home for all tunable game parameters.
 *
 * Difficulty balancing only ever touches this file (and the spawner's use of
 * it). Nothing in the engine hard-codes gameplay constants; everything flows
 * from here so the engine stays data-driven and easy to tune / parameterize
 * for RL training.
 *
 * PLAYABILITY MODEL (why these numbers):
 *   - Obstacles move 1 cell/tick, so obstacle speed in cells/sec == tickRateHz.
 *     Lower tickRate ⇒ slower, more reactable obstacles.
 *   - A jump keeps the player airborne for several ticks. Because an obstacle
 *     occupies the player's column for exactly ONE tick, an N-tick jump gives an
 *     N-tick window in which the jump may be *started* and still clear the
 *     obstacle. Bigger N ⇒ more forgiving timing for BOTH humans and agents.
 *     This is the key to the "one action = a safe jump" contract: an agent (or
 *     human) never needs frame-perfect input.
 */

export interface Config {
  /** Fixed horizontal position of the player. Obstacles move; the dino does not. */
  readonly playerX: number;
  /** Right edge x-coordinate where new obstacles enter. */
  readonly spawnX: number;
  /** An obstacle counts as "passed" (+1 score) once its x is below this. */
  readonly passedThreshold: number;

  /** Ticks airborne for a quick tap (a hop). Forgiving timing window. */
  readonly shortJumpTicks: number;
  /** Ticks airborne for a held press (a float). Longer window / higher arc. */
  readonly longJumpTicks: number;

  /** Spawn cadence. A new obstacle is eligible every `minSpawnGap`..`maxSpawnGap` ticks. */
  readonly minSpawnGap: number;
  readonly maxSpawnGap: number;

  /**
   * Difficulty ramp — obstacle DENSITY rises with score. Obstacle *speed* stays
   * 1 cell/tick, so the integer grid, collision model, and (crucially) an agent's
   * per-tick reaction budget are all untouched; only the spawn gap shrinks.
   *
   * Every `rampScorePerLevel` points the gap window shrinks by `gapShrinkPerLevel`
   * ticks, clamped so it never drops below `minGapFloor`. The floor equals a long
   * jump's airborne window (9): a long-jumping survivor lands and re-arms between
   * obstacles, and the floor stays above the group-merge threshold. This keeps
   * survival provable AND robust to a few ticks of planner latency — verified by
   * sweep: at floor 9 the plan-ahead LLM survives for any jump lead 0..2 and up to
   * 3 ticks of latency, across seeds (at floor 8 only a perfect lead-0 jump lives).
   */
  readonly rampScorePerLevel: number;
  readonly gapShrinkPerLevel: number;
  readonly minGapFloor: number;

  /** Probability (per spawn event) of producing a group of obstacles instead of one. */
  readonly groupChance: number;
  /** When spawning a group, how many cells wide (right of spawnX) it occupies. */
  readonly minGroupSize: number;
  readonly maxGroupSize: number;

  /** Simulation rate, in ticks per second. Drives the server's fixed-rate loop. */
  readonly tickRateHz: number;
}

export const DEFAULT_CONFIG: Config = {
  playerX: 4,
  spawnX: 22, // enters at the right edge of a 900px / 40px canvas
  passedThreshold: 1, // scored once x < playerX (just past the player)

  // Generous, real-Dino-like jumps. A tap floats ~0.6 s, a hold ~0.9 s at 10 Hz.
  shortJumpTicks: 6,
  longJumpTicks: 9,

  // Obstacles spaced ~1.4–2.6 s apart at 10 Hz: time to react AND to release
  // the jump key before the next one (matches real Dino's "tap per obstacle").
  minSpawnGap: 14,
  maxSpawnGap: 26,

  // Ramp: every 5 points, tighten the gap window by 2 ticks, down to a floor of
  // 9 (= longJumpTicks). At the floor obstacles are ~0.9 s apart (~2.9× denser
  // than the easy start) yet always clearable. See the Config docstring above.
  rampScorePerLevel: 5,
  gapShrinkPerLevel: 2,
  minGapFloor: 9,

  // Occasional 2-wide clusters. Both jump types clear them (shortJumpTicks is
  // comfortably wider than any group), so the game is fair by construction.
  groupChance: 0.25,
  minGroupSize: 2,
  maxGroupSize: 2,

  // 10 Hz: obstacles move 10 cells/sec — reactable. The client interpolates
  // between ticks with requestAnimationFrame, so motion still looks smooth.
  tickRateHz: 10,
};
