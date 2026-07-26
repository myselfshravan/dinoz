/**
 * Plan — the structured, timed decision contract for a planning actor.
 *
 * A reactive actor (human keyboard, heuristic) decides one `Action` per tick.
 * A high-latency actor (the LLM) cannot: by the time a reply arrives the world
 * has moved on. But the world is deterministic and the whole obstacle field is
 * visible, so such an actor instead emits a PLAN — a series of actions each
 * bound to a FUTURE tick — and a local executor fires them tick-by-tick. This
 * decouples control from inference latency (see agents/llm/src/Schedule.ts).
 *
 * These shapes are the public contract for that plan and for the LLM's decision
 * `meta`. Like everything else in @dinoz/protocol they are plain JSON: a future
 * planner in another language re-implements them with zero engine changes. The
 * server still relays `meta` verbatim and never reads it — this type only lets
 * the PRODUCER (the LLM agent) and the CONSUMERS (browser inspector / HUD /
 * bench) agree on a shape.
 */

import type { ActionType } from './actions.ts';

/** Risk level a planning actor may self-report for a decision. */
export type RiskLevel = 'low' | 'med' | 'high';

/**
 * One action bound to a specific future tick. `atTick` is the authoritative
 * clock (a wall-clock timestamp is just `atTick / tickRateHz`), so scheduling in
 * ticks is immune to network jitter. `leadTicks` records how far ahead of the
 * target obstacle's arrival the jump was scheduled (for telemetry / the HUD).
 */
export interface ScheduledAction {
  /** The tick at which this action should be APPLIED by the engine. */
  readonly atTick: number;
  readonly action: ActionType;
  /** The obstacle id this action is meant to clear, if any. */
  readonly forObstacleId?: number;
  /** How many ticks before the obstacle's arrival this jump fires. */
  readonly leadTicks?: number;
}

/** A full timed plan produced from a single snapshot. */
export interface ActionPlan {
  /** The tick the producing snapshot was at, when the plan was made. */
  readonly madeAtTick: number;
  readonly entries: readonly ScheduledAction[];
}

/**
 * The opaque `meta` an LLM actor attaches to its actions (relayed verbatim as
 * `peerAction`). Typed here only so the browser inspector / HUD and the bench
 * can read it; the server never inspects it. Every field is best-effort — a
 * degraded model may omit any of them, so consumers must treat them as optional.
 */
export interface LlmDecisionMeta {
  readonly kind: 'llm';
  /** Tick of the snapshot that produced the plan this action came from. */
  readonly plannedAtTick: number;
  /** Tick at which the executor actually fired this action. */
  readonly firedAtTick?: number;
  readonly forObstacleId?: number;
  readonly leadTicks?: number;
  /**
   * Where the fired action came from: a scheduled plan entry, the local
   * safety-governor (plan was late/absent for an imminent obstacle), or an idle
   * gap. Lets the HUD report honest plan-coverage %.
   */
  readonly source?: 'plan' | 'safety' | 'idle';
  readonly model?: string;
  /** The action this meta accompanies. */
  readonly action?: ActionType;
  readonly reason?: string;
  readonly confidence?: number;
  readonly risk?: RiskLevel;
  /** The full plan, present on the tick a fresh plan was produced. */
  readonly plan?: readonly ScheduledAction[];
  readonly latencyMs?: number;
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  readonly totalTokens?: number;
  /** The exact JSON prompt sent to the model (input series). */
  readonly userPrompt?: string;
  readonly systemPrompt?: string;
  /** The raw model reply, for the inspector. */
  readonly rawResponse?: string;
}

/** Runtime guard: is this opaque `meta` an LLM decision trace we can render? */
export function isLlmDecisionMeta(value: unknown): value is LlmDecisionMeta {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { kind?: unknown }).kind === 'llm'
  );
}
