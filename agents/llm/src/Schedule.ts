/**
 * Schedule — the local, deterministic executor that fires an LLM's timed plan.
 *
 * The LLM is slow (~140 ms) relative to a tick (100 ms), so it cannot react per
 * tick. Instead it returns a PLAN: actions each bound to a future tick. This
 * helper holds that plan as a `tick → action` map and answers, every tick,
 * "what should be applied now?" — instantly, with no model in the hot path. That
 * decouples control from inference latency (see agents/llm/src/GroqPolicy.ts and
 * the README's timing math).
 *
 * `atTick` is the engine tick at which the action should be APPLIED. Because the
 * server applies an action on the tick AFTER it arrives, the agent sends the
 * action in response to snapshot `atTick - 1` (a one-tick pipeline). This class
 * is pure — no network, no engine — so it is fully unit-testable.
 */

import type { ActionType, ScheduledAction, Snapshot } from '@dinoz/protocol';

export class Schedule {
  private readonly byApplyTick = new Map<number, ScheduledAction>();

  /**
   * Merge future plan entries. Entries at or before `minApplyTick` (already in
   * the past by the time a plan returns) are dropped. A later entry for the same
   * apply-tick replaces an earlier one (newest plan wins).
   */
  merge(entries: readonly ScheduledAction[], minApplyTick: number): void {
    for (const e of entries) {
      if (e.atTick >= minApplyTick) this.byApplyTick.set(e.atTick, e);
    }
  }

  /** The action scheduled to be applied at exactly `applyTick`, if any. */
  actionForApplyTick(applyTick: number): ScheduledAction | undefined {
    return this.byApplyTick.get(applyTick);
  }

  /** Drop entries whose apply-tick is now in the past (bounded memory). */
  prune(beforeApplyTick: number): void {
    for (const t of this.byApplyTick.keys()) {
      if (t < beforeApplyTick) this.byApplyTick.delete(t);
    }
  }

  /** True if any action is scheduled at/after `applyTick`. */
  hasUpcoming(applyTick: number): boolean {
    for (const t of this.byApplyTick.keys()) if (t >= applyTick) return true;
    return false;
  }

  get size(): number {
    return this.byApplyTick.size;
  }
}

/**
 * Airborne duration of each jump, in ticks. Hardcoded to mirror the LOCKED game
 * rules (DEFAULT_CONFIG.shortJumpTicks / longJumpTicks) — the same way the agent
 * assumes playerX=4. The safety-governor covers any drift if these are retuned.
 */
export const SHORT_JUMP_TICKS = 6;
export const LONG_JUMP_TICKS = 9;

/** Airborne window for an action (0 for a non-jump). */
export function airborneWindow(action: ActionType): number {
  if (action === 'JumpLong') return LONG_JUMP_TICKS;
  if (action === 'JumpShort') return SHORT_JUMP_TICKS;
  return 0;
}

/** The action the executor will apply next tick, and where it came from. */
export interface ExecutorDecision {
  readonly action: ActionType;
  readonly source: 'plan' | 'safety' | 'idle';
  readonly forObstacleId?: number;
  readonly leadTicks?: number;
}

/**
 * Pure executor step: from a snapshot + the current schedule, decide the action
 * to APPLY next tick (`snapshot.tick + 1`). A scheduled plan entry wins; otherwise
 * the safety-governor jumps for an imminent obstacle; otherwise Idle. Shared by
 * the live agent and the headless bench so both run identical control.
 *
 * The safety jump fires regardless of the dino's current `y`: exactly like the
 * unit-tested `survive` policy, a JumpLong requested while airborne is harmlessly
 * absorbed by the engine but, at the boundary where the dino is landing precisely
 * as the next obstacle arrives, that same request executes as a fresh jump — the
 * one case a grounded-only guard would miss and die on.
 */
export function decideExecutorAction(
  snapshot: Snapshot,
  schedule: Schedule,
  opts: { playerX: number; safetyDistance: number },
): ExecutorDecision {
  const scheduled = schedule.actionForApplyTick(snapshot.tick + 1);
  if (scheduled !== undefined) {
    return {
      action: scheduled.action,
      source: 'plan',
      ...(scheduled.forObstacleId === undefined ? {} : { forObstacleId: scheduled.forObstacleId }),
      ...(scheduled.leadTicks === undefined ? {} : { leadTicks: scheduled.leadTicks }),
    };
  }
  let nearest = Infinity;
  for (const o of snapshot.obstacles) {
    const d = o.x - opts.playerX;
    if (d >= 1) nearest = Math.min(nearest, d);
  }
  if (nearest <= opts.safetyDistance) return { action: 'JumpLong', source: 'safety' };
  return { action: 'Idle', source: 'idle' };
}
