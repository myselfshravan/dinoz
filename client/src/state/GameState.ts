import type { Snapshot } from '@dinoz/protocol';

const EMPTY_SNAPSHOT: Snapshot = Object.freeze({
  tick: 0,
  player: { y: 0 },
  obstacles: [],
  score: 0,
  gameOver: false,
});

/**
 * Holds the two most recent server snapshots so the renderer can interpolate
 * between them. The client never simulates — it only smooths the presentation
 * of authoritative state between the fixed-rate ticks. Keeping `previous` and
 * `current` here (with the wall-clock time `current` arrived) is what removes
 * the 15–20 Hz "teleport" stutter without duplicating any game logic.
 */
export class GameState {
  private previousSnapshot: Snapshot = EMPTY_SNAPSHOT;
  private currentSnapshot: Snapshot = EMPTY_SNAPSHOT;
  private currentArrivedAt = 0;
  private readonly listeners = new Set<(snapshot: Snapshot) => void>();

  get current(): Snapshot {
    return this.currentSnapshot;
  }

  get previous(): Snapshot {
    return this.previousSnapshot;
  }

  /** Wall-clock time (ms, performance.now) the current snapshot was received. */
  get currentArrivedAtMs(): number {
    return this.currentArrivedAt;
  }

  update(snapshot: Snapshot, now: number): void {
    this.previousSnapshot = this.currentSnapshot;
    this.currentSnapshot = snapshot;
    this.currentArrivedAt = now;
    for (const listener of this.listeners) listener(snapshot);
  }

  subscribe(listener: (snapshot: Snapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
