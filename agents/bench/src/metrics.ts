/**
 * Bench metrics — the numbers that answer "how well is the agent performing?".
 *
 * Per game we track survival + score AND the planner-efficiency signals that
 * justify the plan-ahead architecture: how many model calls per obstacle, how far
 * ahead jumps are scheduled (lead), how much of the control the PLAN covered vs
 * the safety-governor, and (for the real model) latency + tokens.
 */

export interface GameMetrics {
  readonly policy: string;
  readonly seed: number;
  readonly survivedTicks: number;
  readonly score: number;
  readonly died: boolean;
  /** Number of plans produced (model calls, for an LLM). */
  readonly planCount: number;
  /** Distinct obstacles that appeared ahead of the player. */
  readonly obstaclesSeen: number;
  /** planCount / obstaclesSeen — should be ~1 for a plan-ahead agent. */
  readonly callsPerObstacle: number;
  /** Jump ticks whose action came from the plan. */
  readonly planFires: number;
  /** Jump ticks the safety-governor had to cover. */
  readonly safetyFires: number;
  /** planFires / (planFires + safetyFires) — honest plan coverage of jumps. */
  readonly planCoverage: number;
  /** Mean lead (ticks a plan jump fired before its obstacle's arrival). */
  readonly meanLeadTicks: number;
  /** Per-plan wall latency (real for the model, ~0 for the deterministic mock). */
  readonly latenciesMs: readonly number[];
  /** Total tokens across plans (model only). */
  readonly totalTokens: number;
}

const mean = (xs: readonly number[]): number => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length);

/** Percentile (nearest-rank) of a numeric sample. */
export function percentile(xs: readonly number[], p: number): number {
  if (xs.length === 0) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx]!;
}

export interface Summary {
  readonly policy: string;
  readonly games: number;
  readonly survivalRate: number;
  readonly meanScore: number;
  readonly medianScore: number;
  readonly maxScore: number;
  readonly meanSurvivedTicks: number;
  readonly meanCallsPerObstacle: number;
  readonly meanPlanCoverage: number;
  readonly meanLeadTicks: number;
  readonly latencyP50: number;
  readonly latencyP90: number;
  readonly meanTokensPerObstacle: number;
}

/** Aggregate many games (all the same policy) into a single summary row. */
export function summarize(policy: string, games: readonly GameMetrics[]): Summary {
  const scores = games.map((g) => g.score);
  const latencies = games.flatMap((g) => [...g.latenciesMs]);
  const totalTokens = games.reduce((a, g) => a + g.totalTokens, 0);
  const totalObstacles = games.reduce((a, g) => a + g.obstaclesSeen, 0);
  return {
    policy,
    games: games.length,
    survivalRate: mean(games.map((g) => (g.died ? 0 : 1))),
    meanScore: mean(scores),
    medianScore: percentile(scores, 50),
    maxScore: scores.length ? Math.max(...scores) : 0,
    meanSurvivedTicks: mean(games.map((g) => g.survivedTicks)),
    meanCallsPerObstacle: mean(games.map((g) => g.callsPerObstacle)),
    meanPlanCoverage: mean(games.map((g) => g.planCoverage)),
    meanLeadTicks: mean(games.map((g) => g.meanLeadTicks)),
    latencyP50: percentile(latencies, 50),
    latencyP90: percentile(latencies, 90),
    meanTokensPerObstacle: totalObstacles === 0 ? 0 : totalTokens / totalObstacles,
  };
}
