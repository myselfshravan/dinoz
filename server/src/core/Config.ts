/**
 * Config — the single home for all tunable game parameters.
 *
 * Difficulty balancing only ever touches this file (and the spawner's use of
 * it). Nothing in the engine hard-codes gameplay constants; everything flows
 * from here so the engine stays data-driven and easy to tune / parameterize
 * for RL training.
 */

export interface Config {
  /** Fixed horizontal position of the player. Obstacles move; the dino does not. */
  readonly playerX: number;
  /** Right edge x-coordinate where new obstacles enter. */
  readonly spawnX: number;
  /** How far left of the player an obstacle must be to count as "passed" (+1 score). */
  readonly passedThreshold: number;

  /** Spawn cadence. A new obstacle is eligible every `minSpawnGap`..`maxSpawnGap` ticks. */
  readonly minSpawnGap: number;
  readonly maxSpawnGap: number;

  /** Probability (per spawn event) of producing a group of obstacles instead of one. */
  readonly groupChance: number;
  /** When spawning a group, how many cells wide (left-of-spawnX) it occupies. */
  readonly minGroupSize: number;
  readonly maxGroupSize: number;

  /** Probability (per spawn event) of an airborne 'bird' obstacle vs a ground 'cactus'. */
  readonly birdChance: number;

  /** Simulation rate, in ticks per second. Drives the server's fixed-rate loop. */
  readonly tickRateHz: number;
}

export const DEFAULT_CONFIG: Config = {
  playerX: 4,
  spawnX: 24,
  passedThreshold: 1, // x < playerX - 0  => passed when x < playerX

  minSpawnGap: 6,
  maxSpawnGap: 14,

  groupChance: 0.25,
  minGroupSize: 2,
  maxGroupSize: 3,

  birdChance: 0,

  // 15 Hz keeps the server-authoritative input delay below one 67 ms tick while
  // preserving the spawn and movement pacing this environment was tuned for.
  tickRateHz: 15,
};
