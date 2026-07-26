/**
 * Headless game simulation for benchmarking — drives the REAL engine (no
 * WebSocket) with the SAME control primitives the live LLM agent uses (`Schedule`
 * + `decideExecutorAction` from @dinoz/agent-llm), so the numbers reflect the
 * real agent. Three drivers:
 *
 *   - simulatePlanned  — deterministic mock planner with tick-quantized latency.
 *                        Fast and reproducible; the CI performance guard.
 *   - simulateGroq     — the real GroqPolicy at real-time tick rate (opt-in).
 *   - simulateHeuristic— the reactive reference policy, as a baseline.
 */

import { GameEngine } from '@dinoz/server/core';
import { DEFAULT_CONFIG, type Config } from '@dinoz/server/core/config';
import type { Snapshot } from '@dinoz/protocol';
import { Schedule, decideExecutorAction, type ExecutorDecision } from '@dinoz/agent-llm/schedule';
import { PLAYER_X, parsePlanResponse, type GroqPolicy } from '@dinoz/agent-llm/policy';
import { HeuristicPolicy } from '@dinoz/agent-heuristic/policy';

import type { GameMetrics } from './metrics.ts';

/** A deterministic "reasonable" plan: one JumpLong per visible obstacle at
 * (arrival - lead), routed through the REAL parser so validation/clamping runs. */
export function mockPlanReply(snapshot: Snapshot, lead: number): string {
  const plan = snapshot.obstacles
    .filter((o) => o.x - PLAYER_X >= 1)
    .map((o) => ({ forObstacleId: o.id, action: 'JumpLong', atTick: snapshot.tick + (o.x - PLAYER_X) - lead }));
  return JSON.stringify({ plan, reason: 'mock', confidence: 1, risk: 'low' });
}

/** Accumulates the per-game metrics as the loop runs. */
class Accumulator {
  planCount = 0;
  planFires = 0;
  safetyFires = 0;
  private leadSum = 0;
  private leadCount = 0;
  latencies: number[] = [];
  totalTokens = 0;
  private readonly seen = new Set<number>();

  recordSeen(snapshot: Snapshot): void {
    for (const o of snapshot.obstacles) if (o.x - PLAYER_X >= 1) this.seen.add(o.id);
  }
  recordFire(dec: ExecutorDecision): void {
    if (dec.source === 'plan') {
      this.planFires++;
      if (dec.leadTicks !== undefined) {
        this.leadSum += dec.leadTicks;
        this.leadCount++;
      }
    } else if (dec.source === 'safety') {
      this.safetyFires++;
    }
  }
  recordPlan(latencyMs: number, tokens: number): void {
    this.planCount++;
    this.latencies.push(latencyMs);
    this.totalTokens += tokens;
  }
  finalize(policy: string, seed: number, snap: Snapshot, survivedTicks: number): GameMetrics {
    const jumps = this.planFires + this.safetyFires;
    return {
      policy,
      seed,
      survivedTicks,
      score: snap.score,
      died: snap.gameOver,
      planCount: this.planCount,
      obstaclesSeen: this.seen.size,
      callsPerObstacle: this.seen.size === 0 ? 0 : this.planCount / this.seen.size,
      planFires: this.planFires,
      safetyFires: this.safetyFires,
      planCoverage: jumps === 0 ? 1 : this.planFires / jumps,
      meanLeadTicks: this.leadCount === 0 ? 0 : this.leadSum / this.leadCount,
      latenciesMs: this.latencies,
      totalTokens: this.totalTokens,
    };
  }
}

/** Drop planned ids no longer on screen so future spawns re-trigger planning. */
function prunePlanned(planned: Set<number>, snapshot: Snapshot): void {
  const present = new Set(snapshot.obstacles.map((o) => o.id));
  for (const id of planned) if (!present.has(id)) planned.delete(id);
}

function unhandled(snapshot: Snapshot, planned: Set<number>): boolean {
  return snapshot.obstacles.some((o) => o.x - PLAYER_X >= 1 && !planned.has(o.id));
}

export interface PlannedOptions {
  readonly seed: number;
  readonly maxTicks?: number;
  readonly config?: Config;
  readonly safetyDistance?: number;
  /** Ticks the mock "model call" takes before its plan lands (latency model). */
  readonly latencyTicks?: number;
  /** Ticks of lead the mock schedules each jump with (arrival - lead). */
  readonly lead?: number;
  readonly policyName?: string;
}

/** Deterministic planned run with a mock planner and tick-quantized latency. */
export function simulatePlanned(opts: PlannedOptions): GameMetrics {
  const config = opts.config ?? DEFAULT_CONFIG;
  const maxTicks = opts.maxTicks ?? 4000;
  const safetyDistance = opts.safetyDistance ?? 1;
  const latencyTicks = opts.latencyTicks ?? 2;
  const lead = opts.lead ?? 1;
  const tickIntervalMs = 1000 / config.tickRateHz;

  const engine = new GameEngine(config, opts.seed);
  const schedule = new Schedule();
  const planned = new Set<number>();
  const acc = new Accumulator();
  const inflight: Array<{ readyAt: number; snapshot: Snapshot; reply: string }> = [];
  let planning = false;

  let t = 0;
  for (; t < maxTicks && !engine.isGameOver; t++) {
    const snap = engine.getSnapshot();
    acc.recordSeen(snap);

    // Resolve any mock plans whose latency has elapsed.
    for (let i = inflight.length - 1; i >= 0; i--) {
      if (snap.tick >= inflight[i]!.readyAt) {
        const job = inflight.splice(i, 1)[0]!;
        const { entries } = parsePlanResponse(job.reply, job.snapshot);
        schedule.merge(entries, snap.tick + 1);
        for (const o of job.snapshot.obstacles) if (o.x - PLAYER_X >= 1) planned.add(o.id);
        planning = false;
      }
    }

    schedule.prune(snap.tick);
    prunePlanned(planned, snap);
    const dec = decideExecutorAction(snap, schedule, { playerX: PLAYER_X, safetyDistance });
    acc.recordFire(dec);
    engine.onInput({ action: dec.action });
    engine.tick();

    if (!planning && unhandled(snap, planned)) {
      planning = true;
      acc.recordPlan(Math.round(latencyTicks * tickIntervalMs), 0);
      inflight.push({ readyAt: snap.tick + latencyTicks, snapshot: snap, reply: mockPlanReply(snap, lead) });
    }
  }
  return acc.finalize(opts.policyName ?? 'mock', opts.seed, engine.getSnapshot(), t);
}

export interface GroqOptions {
  readonly seed: number;
  readonly policy: GroqPolicy;
  readonly maxTicks?: number;
  readonly config?: Config;
  readonly safetyDistance?: number;
}

/** Real-time run against the real model. Ticks keep advancing while a plan is in
 * flight (Schedule drops entries whose tick already elapsed) — real latency. */
export function simulateGroq(opts: GroqOptions): Promise<GameMetrics> {
  const config = opts.config ?? DEFAULT_CONFIG;
  const maxTicks = opts.maxTicks ?? 4000;
  const safetyDistance = opts.safetyDistance ?? 1;
  const tickIntervalMs = 1000 / config.tickRateHz;

  const engine = new GameEngine(config, opts.seed);
  const schedule = new Schedule();
  const planned = new Set<number>();
  const acc = new Accumulator();
  let planning = false;
  let t = 0;

  return new Promise((resolve) => {
    const timer = setInterval(() => {
      if (t >= maxTicks || engine.isGameOver) {
        clearInterval(timer);
        resolve(acc.finalize('groq', opts.seed, engine.getSnapshot(), t));
        return;
      }
      const snap = engine.getSnapshot();
      acc.recordSeen(snap);
      schedule.prune(snap.tick);
      prunePlanned(planned, snap);
      const dec = decideExecutorAction(snap, schedule, { playerX: PLAYER_X, safetyDistance });
      acc.recordFire(dec);
      engine.onInput({ action: dec.action });
      engine.tick();
      t++;

      if (!planning && unhandled(snap, planned)) {
        planning = true;
        const planSnap = snap;
        opts.policy
          .planWithTrace(planSnap)
          .then((trace) => {
            schedule.merge(trace.plan.entries, engine.getSnapshot().tick + 1);
            for (const o of planSnap.obstacles) if (o.x - PLAYER_X >= 1) planned.add(o.id);
            acc.recordPlan(trace.latencyMs, trace.totalTokens ?? 0);
          })
          .catch(() => {})
          .finally(() => {
            planning = false;
          });
      }
    }, tickIntervalMs);
  });
}

export interface HeuristicOptions {
  readonly seed: number;
  readonly maxTicks?: number;
  readonly config?: Config;
}

/** Reactive baseline: the HeuristicPolicy decides per tick (no planning). */
export function simulateHeuristic(opts: HeuristicOptions): GameMetrics {
  const config = opts.config ?? DEFAULT_CONFIG;
  const maxTicks = opts.maxTicks ?? 4000;
  const engine = new GameEngine(config, opts.seed);
  const policy = new HeuristicPolicy({ playerX: config.playerX });
  const acc = new Accumulator();
  let t = 0;
  for (; t < maxTicks && !engine.isGameOver; t++) {
    const snap = engine.getSnapshot();
    acc.recordSeen(snap);
    const action = policy.decide(snap);
    engine.onInput(action);
    engine.tick();
  }
  return acc.finalize('heuristic', opts.seed, engine.getSnapshot(), t);
}
