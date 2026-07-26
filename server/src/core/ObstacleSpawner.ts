/**
 * ObstacleSpawner — decides when and what to spawn, using the seeded RNG.
 *
 * This is the ONLY module that knows about obstacle variety. The game is kept
 * deliberately simple (classic Dino): a single ground obstacle, sometimes in a
 * short group. Adding a new obstacle type later means changing only this file
 * (plus the ObstacleType union in the protocol).
 *
 * Group width is capped at `maxAirborneTicks` so a fully-held ("long") jump can
 * always clear the widest group — the game stays fair by construction.
 *
 * Stateless w.r.t. the world except for its own spawn countdown, which is
 * itself RNG-driven so the whole stream is deterministic given the seed.
 */

import type { ObstacleType } from '@dinoz/protocol';
import type { Config } from './Config.ts';
import type { Rng } from './rng.ts';
import type { Obstacle, WorldState } from './types.ts';

const GROUND_OBSTACLE: ObstacleType = 'cactus';

/**
 * The spawn-gap window for a given score — pure and deterministic, so it is
 * directly unit-testable and identical on every replay of the same run. The
 * window shrinks with the difficulty level (obstacles get denser), clamped to
 * `minGapFloor`; `max` can never fall below `min`, so `rng.int(min, max)` is
 * always valid even once both ends hit the floor.
 */
export function spawnGapRange(config: Config, score: number): [min: number, max: number] {
  const level = Math.floor(Math.max(0, score) / config.rampScorePerLevel);
  const shrink = level * config.gapShrinkPerLevel;
  const min = Math.max(config.minGapFloor, config.minSpawnGap - shrink);
  const max = Math.max(min, config.maxSpawnGap - shrink);
  return [min, max];
}

export class ObstacleSpawner {
  private ticksUntilNextSpawn: number;

  constructor(
    private readonly config: Config,
    private readonly rng: Rng,
  ) {
    // First obstacle appears after an initial gap, not on tick 0.
    this.ticksUntilNextSpawn = this.config.minSpawnGap;
  }

  /** Called once per tick. Spawns obstacle(s) at the right edge when due. */
  maybeSpawn(world: WorldState): void {
    this.ticksUntilNextSpawn -= 1;
    if (this.ticksUntilNextSpawn > 0) return;

    const isGroup = this.rng.chance(this.config.groupChance);
    const size = isGroup
      ? this.clampGroupSize(this.rng.int(this.config.minGroupSize, this.config.maxGroupSize))
      : 1;

    for (let i = 0; i < size; i++) {
      world.obstacles.push(this.makeCell(world, this.config.spawnX + i));
    }

    // Reseed the countdown from the score-driven window: denser as the run goes
    // on. Deterministic — score is deterministic and one rng draw is consumed
    // regardless, so identical seed + actions still yields identical spawns.
    const [minGap, maxGap] = spawnGapRange(this.config, world.score);
    this.ticksUntilNextSpawn = this.rng.int(minGap, maxGap);
  }

  /**
   * Never spawn a group wider than the shortest jump can clear. An N-tick jump
   * clears an N-wide group, and shortJumpTicks is the smaller of the two jump
   * lengths, so clamping to it keeps every group fair for any jump.
   */
  private clampGroupSize(size: number): number {
    return Math.min(size, this.config.shortJumpTicks);
  }

  private makeCell(world: WorldState, x: number): Obstacle {
    const id = world.nextObstacleId++;
    return { id, x, y: 0, type: GROUND_OBSTACLE, scored: false };
  }
}
