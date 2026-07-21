import type { Snapshot } from '@dinoz/protocol';

export class GameState {
  private snapshot: Snapshot = Object.freeze({ tick: 0, player: { y: 0 }, obstacles: [], score: 0, gameOver: false });
  private readonly listeners = new Set<(snapshot: Snapshot) => void>();

  get current(): Snapshot {
    return this.snapshot;
  }

  update(snapshot: Snapshot): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener(snapshot);
  }

  subscribe(listener: (snapshot: Snapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
