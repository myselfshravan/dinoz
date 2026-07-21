import type { Action } from '@dinoz/protocol';

/**
 * Translates keyboard input into protocol actions. Contains NO game rules — it
 * only decides which Action to emit and when. The engine owns all physics.
 *
 * Feel (classic Dino):
 *   - Press Up/Space  → emit JumpShort IMMEDIATELY (zero perceived latency).
 *   - Keep holding     → after `longPressMs`, upgrade to JumpLong so the dino
 *                        floats a second tick and can clear a group.
 *   - Release          → emit Idle so the server's latest-action replay stops
 *                        re-triggering a jump once the dino has landed.
 *
 * Emitting on key-DOWN (not key-up) is what makes the control feel instant.
 */
export class InputHandler {
  private held = false;
  private longTimer: number | undefined;

  constructor(
    private readonly sendAction: (action: Action) => void,
    private readonly longPressMs = 140,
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
      this.clearLongTimer();
    };
  }

  private static isJumpKey(event: KeyboardEvent): boolean {
    return event.code === 'Space' || event.code === 'ArrowUp';
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (!InputHandler.isJumpKey(event)) return;
    event.preventDefault();
    if (event.repeat || this.held) return; // ignore OS key-repeat
    this.held = true;

    // Fire instantly — this is the responsiveness fix.
    this.emit('JumpShort');

    // If the key is still down after the threshold, upgrade to a long jump.
    this.clearLongTimer();
    this.longTimer = window.setTimeout(() => {
      if (this.held) this.emit('JumpLong');
    }, this.longPressMs);
  }

  private onKeyUp(event: KeyboardEvent): void {
    if (!InputHandler.isJumpKey(event)) return;
    event.preventDefault();
    if (!this.held) return;
    this.held = false;
    this.clearLongTimer();
    // Stop replaying a jump: the server holds the last action until replaced.
    this.emit('Idle');
  }

  private emit(action: Action['action']): void {
    this.log('emit', { action });
    this.sendAction({ action, clientTimestamp: Date.now() });
  }

  private clearLongTimer(): void {
    if (this.longTimer !== undefined) {
      window.clearTimeout(this.longTimer);
      this.longTimer = undefined;
    }
  }

  private log(event: string, data: Record<string, unknown>): void {
    if (this.debug) console.debug(`[dinoz/client] ${event}`, { at: Date.now(), ...data });
  }
}
