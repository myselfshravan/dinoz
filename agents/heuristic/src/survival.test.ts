import { test } from 'node:test';
import assert from 'node:assert/strict';

import { GameEngine } from '@dinoz/server/core';
import { DEFAULT_CONFIG } from '@dinoz/server/core/config';
import { HeuristicPolicy } from './HeuristicPolicy.ts';

/**
 * The load-bearing test: run the HeuristicPolicy against the REAL engine, with
 * NO network, and prove the game is actually playable — i.e. that an agent
 * seeing only Snapshots and emitting only Actions can survive and score.
 *
 * If this passes for many seeds, the difficulty is fair for both agents AND
 * humans (a human has strictly more reaction time than this reactive policy).
 * If it starts failing, the tuning in DEFAULT_CONFIG has become unfair — this
 * is the regression guard for the "impossible to play" problem.
 */

/** Play one full game with the policy driving the engine; return the outcome. */
function playOut(seed: number, maxTicks = 2000): { survivedTicks: number; score: number; died: boolean } {
  const engine = new GameEngine(DEFAULT_CONFIG, seed);
  const policy = new HeuristicPolicy({ playerX: DEFAULT_CONFIG.playerX });

  let t = 0;
  for (; t < maxTicks; t++) {
    const action = policy.decide(engine.getSnapshot());
    engine.onInput(action);
    engine.tick();
    if (engine.isGameOver) break;
  }
  const snap = engine.getSnapshot();
  return { survivedTicks: t, score: snap.score, died: snap.gameOver };
}

test('heuristic agent survives a long run and scores (game is playable)', () => {
  const result = playOut(1);
  assert.equal(result.died, false, `agent died at tick ${result.survivedTicks}`);
  assert.ok(result.score >= 10, `expected a healthy score, got ${result.score}`);
});

test('heuristic agent is robust across many seeds', () => {
  const seeds = [1, 2, 3, 7, 13, 42, 99, 123, 777, 2024];
  const survivedTo = 1500;
  const failures: string[] = [];

  for (const seed of seeds) {
    const r = playOut(seed, survivedTo);
    // Either it reached the tick cap alive, or it scored well before ending.
    if (r.died && r.score < 10) {
      failures.push(`seed ${seed}: died at tick ${r.survivedTicks} with score ${r.score}`);
    }
  }

  assert.deepEqual(failures, [], `agent should reliably survive/score:\n${failures.join('\n')}`);
});

test('a do-nothing player dies — proving obstacles are actually lethal', () => {
  // Sanity check the difficulty is non-trivial: idling must eventually lose.
  const engine = new GameEngine(DEFAULT_CONFIG, 5);
  let died = false;
  for (let t = 0; t < 500; t++) {
    engine.onInput({ action: 'Idle' });
    engine.tick();
    if (engine.isGameOver) {
      died = true;
      break;
    }
  }
  assert.ok(died, 'idling should not be a viable strategy');
});
