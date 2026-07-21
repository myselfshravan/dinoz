/**
 * Actions — the only thing any actor (human keyboard, heuristic, RL, LLM, remote
 * process) ever produces. The engine never knows which kind of actor produced it.
 *
 * This is the client → server direction.
 */

/** The three things a player can do on any given tick. */
export type ActionType = 'JumpShort' | 'JumpLong' | 'Idle';

/**
 * A single action. `clientTimestamp` is informational only — the server is
 * authoritative on time and never trusts the client's clock for simulation.
 */
export interface Action {
  readonly action: ActionType;
  readonly clientTimestamp?: number;
}

/** Set of valid action literal strings, for runtime validation on the server. */
export const ACTION_TYPES: ReadonlySet<string> = new Set([
  'JumpShort',
  'JumpLong',
  'Idle',
]);

/** Runtime type guard for an unknown inbound payload. */
export function isAction(value: unknown): value is Action {
  if (typeof value !== 'object' || value === null) return false;
  const action = (value as { action?: unknown }).action;
  return typeof action === 'string' && ACTION_TYPES.has(action);
}
