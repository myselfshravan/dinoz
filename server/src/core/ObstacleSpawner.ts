/**
 * ObstacleSpawner — decides when and what to spawn, using the seeded RNG.
 *
 * This is the ONLY module that knows about obstacle variety. Adding a new
 * obstacle type means changing only this file (plus the ObstacleType union in
 * the protocol). The rest of the engine is oblivious.
 *
 * Stateless w.r.t. the world except for its own spawn countdown, which is
 * itself RNG-driven so the whole stream is deterministic given the seed.
 */

import type { ObstacleType } from '@dinoz/protocol';
import type { Config } from './Config.ts';
import type { Rng } from './rng.ts';
import type { Obstacle, WorldState } from './types.ts';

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
    if (isGroup) {
      const size = this.rng.int(this.config.minGroupSize, this.config.maxGroupSize);
      const type = this.pickType();
      for (let i = 0; i < size; i++) {
        world.obstacles.push(this.makeCell(world, this.config.spawnX + i, type));
      }
    } else {
      const type = this.pickType();
      world.obstacles.push(this.makeCell(world, this.config.spawnX, type));
    }

    this.ticksUntilNextSpawn = this.rng.int(this.config.minSpawnGap, this.config.maxSpawnGap);
  }

  private pickType(): ObstacleType {
    return this.rng.chance(this.config.birdChance) ? 'bird' : 'cactus';
  }

  private makeCell(world: WorldState, x: number, type: ObstacleType): Obstacle {
    const id = world.nextObstacleId++;
    return {
      id,
      x,
      y: type === 'bird' ? 1 : 0,
      type,
      scored: false,
    };
  }
}
