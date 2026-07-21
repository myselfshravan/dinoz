import type { Action, Snapshot } from '@dinoz/protocol';

/**
 * Policy — the single decision-making interface every agent implements.
 *
 * Given the latest authoritative snapshot, return the action to play. It may be
 * synchronous (heuristic, RL) or asynchronous (LLM, remote service). The SDK
 * never blocks the game on a slow policy — see AgentPlayer.
 *
 * This is intentionally identical for every actor: heuristic, RL, LLM, remote.
 * The engine never learns which one produced an action.
 */
export interface Policy {
  /** Human-readable name, for logs / dashboards. */
  readonly name: string;
  /** Decide the next action from the current snapshot. */
  decide(snapshot: Snapshot): Action | Promise<Action>;
}
