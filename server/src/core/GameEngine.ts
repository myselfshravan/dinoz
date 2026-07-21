/**
 * GameEngine — the pure, deterministic core.
 *
 * Owns world state and orchestrates Physics / Collision / ObstacleSpawner.
 * It has ZERO knowledge of: WebSockets, HTTP, canvas, DOM, timers, the network,
 * or who produced an action. Every actor (human, heuristic, RL, LLM, remote)
 * looks identical to it.
 *
 * Determinism contract: identical seed + identical action sequence (via
 * onInput/tick) ⇒ identical snapshot sequence. No wall-clock time, no async,
 * no hidden state outside `world` and the spawner's RNG-driven countdown.
 *
 * Public API intentionally mirrors a tiny Gym-like environment:
 *   onInput(action) — stage the latest action for the next tick
 *   tick()           — advance the simulation one tick using the staged action
 *   reset(seed)      — reinitialize deterministically
 *   getSnapshot()    — immutable projection for consumers
 */

import { type Action, type Snapshot, type ObstacleSnapshot, type ObstacleType } from '@dinoz/protocol';

import { DEFAULT_CONFIG, type Config } from './Config.ts';
import { createRng, type Rng } from './rng.ts';
import { applyJump, moveObstacles, cullObstacles } from './Physics.ts';
import { isCollision } from './Collision.ts';
import { ObstacleSpawner } from './ObstacleSpawner.ts';
import type { WorldState } from './types.ts';

export class GameEngine {
  private readonly config: Config;
  private rng: Rng;
  private spawner: ObstacleSpawner;
  private world: WorldState;
  private currentAction: Action = { action: 'Idle' };

  constructor(config: Config = DEFAULT_CONFIG, seed: number = 1) {
    this.config = config;
    this.rng = createRng(seed);
    this.spawner = new ObstacleSpawner(this.config, this.rng);
    this.world = GameEngine.initialWorld();
  }

  private static initialWorld(): WorldState {
    return {
      tick: 0,
      player: { y: 0, airborneTicks: 0, awaitingRelease: false },
      obstacles: [],
      score: 0,
      gameOver: false,
      nextObstacleId: 1,
    };
  }

  /** Stage the latest action. The session calls this whenever input arrives. */
  onInput(action: Action): void {
    this.currentAction = action;
  }

  /** Advance exactly one tick. No-op once the game is over. */
  tick(): void {
    if (this.world.gameOver) return;

    const action = this.currentAction;

    // (1) Resolve the player's jump / vertical state from the staged action.
    applyJump(this.world.player, action, this.config.shortJumpTicks, this.config.longJumpTicks);

    // (2) Spawn obstacles at the right edge (RNG-driven, deterministic).
    this.spawner.maybeSpawn(this.world);

    // (3) Move every obstacle one unit left.
    moveObstacles(this.world);

    // (4) Collision check.
    if (isCollision(this.world, this.config)) {
      this.world.gameOver = true;
    }

    // (5) Score: count cells that have fully passed the player, once each.
    this.scorePassed();

    // (6) Drop obstacles that have left the field (bounded memory).
    cullObstacles(this.world, -2);

    // (7) Advance time.
    this.world.tick += 1;

    // After applying, the staged action is consumed; subsequent ticks without
    // new input replay Idle (the engine never invents a jump).
    this.currentAction = { action: 'Idle' };
  }

  private scorePassed(): void {
    for (const o of this.world.obstacles) {
      if (!o.scored && o.x < this.config.playerX - (this.config.passedThreshold - 1)) {
        o.scored = true;
        this.world.score += 1;
      }
    }
  }

  /** Reinitialize the world deterministically from a seed. */
  reset(seed: number = 1): void {
    this.rng = createRng(seed);
    this.spawner = new ObstacleSpawner(this.config, this.rng);
    this.world = GameEngine.initialWorld();
    this.currentAction = { action: 'Idle' };
  }

  /** Immutable projection of the current world for rendering / decisions. */
  getSnapshot(): Snapshot {
    const obstacles: ObstacleSnapshot[] = this.world.obstacles.map((o) => ({
      id: o.id,
      x: o.x,
      type: o.type as ObstacleType,
    }));
    return Object.freeze({
      tick: this.world.tick,
      player: Object.freeze({ y: this.world.player.y }),
      obstacles: Object.freeze(obstacles),
      score: this.world.score,
      gameOver: this.world.gameOver,
    });
  }

  /** Convenience for tests / tooling: current tick number. */
  get tickCount(): number {
    return this.world.tick;
  }

  get isGameOver(): boolean {
    return this.world.gameOver;
  }
}
