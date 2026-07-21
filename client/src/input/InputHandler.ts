import type { Action } from '@dinoz/protocol';

/** Converts keyboard press duration into protocol actions; it contains no game rules. */
export class InputHandler {
  private pressedAt: number | undefined;
  private releaseTimer: number | undefined;

  constructor(private readonly sendAction: (action: Action) => void, private readonly longPressMs = 180) {}

  attach(target: Window = window): () => void {
    const down = (event: KeyboardEvent) => this.onKeyDown(event);
    const up = (event: KeyboardEvent) => this.onKeyUp(event);
    target.addEventListener('keydown', down);
    target.addEventListener('keyup', up);
    return () => {
      target.removeEventListener('keydown', down);
      target.removeEventListener('keyup', up);
    };
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (event.code !== 'Space' && event.code !== 'ArrowUp') return;
    event.preventDefault();
    if (event.repeat || this.pressedAt !== undefined) return;
    this.pressedAt = performance.now();
  }

  private onKeyUp(event: KeyboardEvent): void {
    if (event.code !== 'Space' && event.code !== 'ArrowUp') return;
    event.preventDefault();
    if (this.pressedAt === undefined) return;
    const action: Action = { action: performance.now() - this.pressedAt >= this.longPressMs ? 'JumpLong' : 'JumpShort', clientTimestamp: Date.now() };
    this.pressedAt = undefined;
    this.sendAction(action);
    if (this.releaseTimer !== undefined) window.clearTimeout(this.releaseTimer);
    // Prevent the server's latest-action replay from triggering another jump.
    this.releaseTimer = window.setTimeout(() => this.sendAction({ action: 'Idle' }), 80);
  }
}
