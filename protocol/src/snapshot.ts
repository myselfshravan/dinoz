/**
 * Snapshots — the only thing every consumer (browser renderer, agent policy,
 * recorder) ever receives. They are an immutable projection of internal engine
 * state; implementation details (spawn timers, scored flags, RNG) are never
 * leaked.
 *
 * This is the server → client/agent direction.
 */

/** A logical obstacle kind. Adding a new type only touches the server's spawner. */
export type ObstacleType =
  | 'cactus' // ground obstacle (y = 0); jump over it
  | 'bird'; // airborne obstacle (y = 1); stay grounded to avoid

/**
 * A single obstacle cell as seen by consumers. The id is stable for the life of
 * the obstacle so a renderer/policy can track it across ticks.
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
