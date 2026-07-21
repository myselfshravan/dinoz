import type { Action, Snapshot } from '@dinoz/protocol';
import type { Policy } from './Policy.ts';

/**
 * AgentPlayer — bridges a (possibly slow, possibly async) Policy to the game's
 * "latest action wins" contract WITHOUT ever blocking.
 *
 * Behaviour:
 *   - `observe(snapshot)` records the newest snapshot and, if the policy isn't
 *     already thinking, kicks off a decision.
 *   - While a decision is in flight, newer snapshots just replace the pending
 *     one; when the policy returns, we decide again from the freshest snapshot
 *     (stale intermediate snapshots are skipped — you always act on "now").
 *   - `currentAction` holds the last decision. A caller re-sends it every tick,
 *     so policy latency becomes a natural difficulty parameter rather than a
 *     stall. This is exactly how the browser and the server's replay behave.
 *
 * This is pure orchestration — no transport, no engine. Unit-testable.
 */
export class AgentPlayer {
  private latestSnapshot: Snapshot | undefined;
  private deciding = false;
  private _currentAction: Action = { action: 'Idle' };

  constructor(
    private readonly policy: Policy,
    /** Called whenever a NEW action is decided (e.g. to send it over the wire). */
    private readonly onAction: (action: Action) => void = () => {},
  ) {}

  /** The most recent decision; replay this every tick until it changes. */
  get currentAction(): Action {
    return this._currentAction;
  }

  /** Feed the newest snapshot; may trigger an async decision. */
  observe(snapshot: Snapshot): void {
    this.latestSnapshot = snapshot;
    if (!this.deciding) void this.decideLoop();
  }

  private async decideLoop(): Promise<void> {
    this.deciding = true;
    try {
      while (this.latestSnapshot !== undefined) {
        const snapshot = this.latestSnapshot;
        this.latestSnapshot = undefined; // consume; newer ones will re-trigger
        const action = await this.policy.decide(snapshot);
        this._currentAction = action;
        this.onAction(action);
      }
    } finally {
      this.deciding = false;
    }
  }
}
