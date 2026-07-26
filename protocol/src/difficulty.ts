/**
 * Difficulty — a shared, derived VIEW of the score.
 *
 * The engine's actual difficulty ramp (how spawn gaps tighten) lives in the
 * server's Config/ObstacleSpawner — that's the authoritative gameplay tuning.
 * This helper is only a small pure projection of `score` into a human-facing
 * "tier", used by the browser HUD and the LLM prompt so both describe difficulty
 * the same way. It intentionally holds no gameplay effect; it's presentation.
 */

/** Score points per difficulty tier (display/prompt granularity). */
export const SCORE_PER_TIER = 5;

/** 0-based difficulty tier derived from the current score. */
export function difficultyTier(score: number): number {
  return Math.max(0, Math.floor(score / SCORE_PER_TIER));
}
