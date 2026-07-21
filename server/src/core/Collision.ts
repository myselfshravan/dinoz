/**
 * Collision — pure predicate over the player and obstacles.
 *
 * Game over when an obstacle cell is at the player's x AND the same y.
 * No mutation, no I/O.
 */

import type { Config } from './Config.ts';
import type { Player, Obstacle, WorldState } from './types.ts';

/** True if a single obstacle cell overlaps the player's cell this tick. */
export function hitsPlayer(obstacle: Obstacle, player: Player, config: Config): boolean {
  return obstacle.x === config.playerX && obstacle.y === player.y;
}

/** True if any obstacle overlaps the player this tick. */
export function isCollision(world: WorldState, config: Config): boolean {
  return world.obstacles.some((o) => hitsPlayer(o, world.player, config));
}
