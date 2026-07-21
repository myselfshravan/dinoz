import type { Action } from '@dinoz/protocol';

/** Converts keyboard press duration into protocol actions; it contains no game rules. */
export class InputHandler {
  private pressedAt: number | undefined;
  private releaseTimer: number | undefined;

  constructor(
    private readonly sendAction: (action: Action) => void,
    private readonly longPressMs = 180,
    private readonly debug = import.meta.env.DEV,
  ) {}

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
    this.log('key-down', { code: event.code });
  }

  private onKeyUp(event: KeyboardEvent): void {
    if (event.code !== 'Space' && event.code !== 'ArrowUp') return;
    event.preventDefault();
    if (this.pressedAt === undefined) return;
    const action: Action = { action: performance.now() - this.pressedAt >= this.longPressMs ? 'JumpLong' : 'JumpShort', clientTimestamp: Date.now() };
    const heldMs = performance.now() - this.pressedAt;
    this.pressedAt = undefined;
    this.log('key-up', { code: event.code, heldMs: Math.round(heldMs), action: action.action });
    this.sendAction(action);
    if (this.releaseTimer !== undefined) window.clearTimeout(this.releaseTimer);
    // Prevent the server's latest-action replay from triggering another jump.
    this.releaseTimer = window.setTimeout(() => {
      this.log('idle-release', {});
      this.sendAction({ action: 'Idle' });
    }, 80);
  }

  private log(event: string, data: Record<string, unknown>): void {
    if (this.debug) console.debug(`[dinoz/client] ${event}`, { at: Date.now(), ...data });
  }
}
