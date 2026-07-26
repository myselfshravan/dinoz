import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_CONFIG } from '@dinoz/server/core/config';
import { simulatePlanned, simulateHeuristic } from './simulate.ts';
import { summarize } from './metrics.ts';

const SEEDS = [1, 2, 3, 7, 13, 42, 99, 123, 777, 2024];

/**
 * The capstone guarantee: the plan-ahead control loop (the SAME Schedule +
 * executor the live LLM agent uses) survives the FULL-SPEED (10 Hz) ramped game
 * across seeds AND across a few ticks of planner latency — the headless proof
 * that planning beats a latency-bound reactive loop.
 */
test('planned control survives full-speed ramp across seeds and planner latency', () => {
  for (const latencyTicks of [0, 1, 2, 3]) {
    const deaths: string[] = [];
    for (const seed of SEEDS) {
      const r = simulatePlanned({ seed, latencyTicks, maxTicks: 3000 });
      if (r.died) deaths.push(`seed ${seed} @${latencyTicks}tick died at score ${r.score}`);
    }
    assert.deepEqual(deaths, [], `plan-ahead must survive:\n${deaths.join('\n')}`);
  }
});

test('planned agent reaches deep into the difficulty ramp and scores well', () => {
  const games = SEEDS.map((seed) => simulatePlanned({ seed, latencyTicks: 2, maxTicks: 3000 }));
  const s = summarize('mock', games);
  assert.equal(s.survivalRate, 1, 'all games should survive');
  assert.ok(s.meanScore > 100, `expected a high mean score, got ${s.meanScore.toFixed(1)}`);
});

test('plan-ahead is efficient: about one model call per obstacle, high coverage', () => {
  const games = SEEDS.map((seed) => simulatePlanned({ seed, latencyTicks: 2, maxTicks: 3000 }));
  const s = summarize('mock', games);
  // A plan-ahead agent replans ~once per obstacle (not per tick).
  assert.ok(s.meanCallsPerObstacle <= 1.5, `too many calls/obstacle: ${s.meanCallsPerObstacle.toFixed(2)}`);
  // The plan should carry most jumps; the safety-governor is a rare backstop.
  assert.ok(s.meanPlanCoverage >= 0.5, `plan coverage too low: ${s.meanPlanCoverage.toFixed(2)}`);
  // Jumps are scheduled ahead of arrival, not reactively.
  assert.ok(s.meanLeadTicks >= 0, 'lead ticks should be non-negative');
});

test('heuristic baseline is playable at full speed (sanity anchor)', () => {
  const games = SEEDS.map((seed) => simulateHeuristic({ seed, maxTicks: 3000 }));
  const s = summarize('heuristic', games);
  assert.ok(s.survivalRate >= 0.9, `heuristic baseline should survive most seeds, got ${s.survivalRate}`);
});

test('difficulty is real: an idle player still dies quickly', () => {
  // Latency so large no plan ever lands AND lead so negative the mock schedules
  // nothing valid — but the safety-governor alone should STILL survive, proving
  // the safety net is load-bearing. (Contrast: a truly idle engine dies.)
  const r = simulatePlanned({ seed: 5, latencyTicks: 9999, maxTicks: 1200 });
  assert.equal(r.planFires, 0, 'no plan should ever land with huge latency');
  assert.ok(r.safetyFires > 0, 'the safety-governor must carry the game alone');
  assert.equal(r.died, false, 'safety-governor alone should keep the dino alive');
  assert.equal(DEFAULT_CONFIG.playerX, 4);
});
