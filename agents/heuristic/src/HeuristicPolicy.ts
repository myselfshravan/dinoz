import type { Action, Snapshot } from '@dinoz/protocol';
import type { Policy } from '@dinoz/agent-sdk';

export interface HeuristicOptions {
  /** Player's fixed column. Obstacles are dangerous as they approach this x. */
  readonly playerX?: number;
  /**
   * Distance (in cells) ahead of the player at which to trigger a jump. Because
   * a jump lasts several ticks, jumping when the nearest obstacle is within this
   * many cells reliably clears it — no frame-perfect timing needed.
   */
  readonly reactDistance?: number;
  /** Use a long jump when a contiguous group is detected, else a short hop. */
  readonly longJumpForGroups?: boolean;
}

/**
 * HeuristicPolicy — a simple, robust obstacle-avoider. This is the reference
 * demonstration that an agent plays with EXACTLY the same inputs/outputs a human
 * does: it sees a Snapshot and returns an Action, nothing more.
 *
 * Strategy:
 *   - Find the nearest not-yet-passed obstacle ahead of the player.
 *   - If it is within `reactDistance`, jump. If the obstacle is part of a
 *     2+ wide group, use a long jump to float across it; otherwise a short hop.
 *   - Otherwise idle (which also releases the jump key so the next press works).
 *
 * It is pure and synchronous — trivially deterministic and unit-testable.
 */
export class HeuristicPolicy implements Policy {
  readonly name = 'heuristic';
  private readonly playerX: number;
  private readonly reactDistance: number;
  private readonly longJumpForGroups: boolean;

  constructor(options: HeuristicOptions = {}) {
    this.playerX = options.playerX ?? 4;
    this.reactDistance = options.reactDistance ?? 3;
    this.longJumpForGroups = options.longJumpForGroups ?? true;
  }

  decide(snapshot: Snapshot): Action {
    // Obstacles ahead of (or at) the player, nearest first.
    const ahead = snapshot.obstacles
      .filter((o) => o.x >= this.playerX)
      .sort((a, b) => a.x - b.x);

    const nearest = ahead[0];
    if (nearest === undefined) return { action: 'Idle' };

    const distance = nearest.x - this.playerX;
    if (distance > this.reactDistance) return { action: 'Idle' };

    // Detect a contiguous group starting at the nearest obstacle.
    const isGroup =
      this.longJumpForGroups &&
      ahead.some((o) => o.id !== nearest.id && o.x === nearest.x + 1);

    return { action: isGroup ? 'JumpLong' : 'JumpShort' };
  }
}
