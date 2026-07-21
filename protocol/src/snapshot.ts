/**
 * Snapshots — the only thing every consumer (browser renderer, agent policy,
 * recorder) ever receives. They are an immutable projection of internal engine
 * state; implementation details (spawn timers, scored flags, RNG) are never
 * leaked.
 *
 * This is the server → client/agent direction.
 */

/**
 * A logical obstacle kind. The game is intentionally simple — a single ground
 * obstacle, like the classic Dino cactus. The union is kept as a named type so
 * a new kind only touches the server's spawner + this line, never consumers'
 * control flow.
 */
export type ObstacleType = 'cactus';

/**
 * A single obstacle cell as seen by consumers. The id is stable for the life of
 * the obstacle so a renderer/policy can track it across ticks (and interpolate
 * its motion smoothly between ticks).
 */
export interface ObstacleSnapshot {
  readonly id: number;
  readonly x: number;
  readonly type: ObstacleType;
}

/**
 * The complete, immutable view of one tick of the world.
 * Everything required to render or to decide an action — and nothing more.
 */
export interface Snapshot {
  readonly tick: number;
  readonly player: {
    readonly y: number; // 0 = ground, 1 = airborne
  };
  readonly obstacles: readonly ObstacleSnapshot[];
  readonly score: number;
  readonly gameOver: boolean;
}
