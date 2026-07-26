import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Snapshot } from '@dinoz/protocol';
import {
  actionFromModelText,
  buildPlannerInput,
  clampApplyTick,
  parsePlanResponse,
} from './GroqPolicy.ts';
import { LONG_JUMP_TICKS, SHORT_JUMP_TICKS } from './Schedule.ts';

/** A snapshot at tick 100 with a 2-wide group at x=12/13 and a lone cactus at x=20. */
function scene(): Snapshot {
  return {
    tick: 100,
    player: { y: 0 },
    obstacles: [
      { id: 7, x: 12, type: 'cactus' },
      { id: 8, x: 13, type: 'cactus' },
      { id: 9, x: 20, type: 'cactus' },
    ],
    score: 8,
    gameOver: false,
  };
}

test('actionFromModelText extracts a valid action, defaults junk to Idle', () => {
  assert.equal(actionFromModelText('JumpShort'), 'JumpShort');
  assert.equal(actionFromModelText('I choose JumpLong now.'), 'JumpLong');
  assert.equal(actionFromModelText('Leap'), 'Idle');
});

test('buildPlannerInput reports each obstacle with its exact arrival tick and group width', () => {
  const input = buildPlannerInput(scene());
  assert.equal(input.currentTick, 100);
  assert.equal(input.player.grounded, true);
  assert.equal(input.difficultyTier, 1); // score 8 -> tier floor(8/5) = 1
  // Sorted by distance; arrivesAtTick = tick + distance.
  assert.deepEqual(
    input.obstacles.map((o) => [o.id, o.distance, o.arrivesAtTick, o.width]),
    [
      [7, 8, 108, 2], // head of a contiguous 2-wide group
      [8, 9, 109, 1],
      [9, 16, 116, 1],
    ],
  );
  // Passed obstacles (distance < 1) are excluded.
  const withPassed = buildPlannerInput({ ...scene(), obstacles: [{ id: 1, x: 3, type: 'cactus' }] });
  assert.equal(withPassed.obstacles.length, 0);
});

test('clampApplyTick keeps a jump in its feasible window', () => {
  // Obstacle arrives at 108; a JumpLong (window 9) is feasible in [101, 108]
  // (never before currentTick+1, and early enough that the float still covers 108).
  assert.equal(clampApplyTick(106, 108, 'JumpLong', 100), 106); // in range, respected
  assert.equal(clampApplyTick(50, 108, 'JumpLong', 100), 101); // too early -> currentTick+1
  assert.equal(clampApplyTick(200, 108, 'JumpLong', 100), 108); // too late -> arrival
  assert.equal(clampApplyTick(undefined, 108, 'JumpLong', 100), 106); // derived = arrival - lead
  // Never schedule in the past.
  assert.ok(clampApplyTick(90, 101, 'JumpShort', 100) >= 101);
  // Window is action-dependent.
  const shortEarliest = clampApplyTick(0, 120, 'JumpShort', 100);
  assert.equal(shortEarliest, 120 - SHORT_JUMP_TICKS + 1);
  const longEarliest = clampApplyTick(0, 120, 'JumpLong', 100);
  assert.equal(longEarliest, 120 - LONG_JUMP_TICKS + 1);
});

test('parsePlanResponse validates a structured plan and clamps ticks', () => {
  const raw =
    '{"plan":[{"forObstacleId":7,"action":"JumpLong","atTick":106},' +
    '{"forObstacleId":9,"action":"JumpShort","atTick":115}],' +
    '"reason":"group then single","confidence":0.9,"risk":"low"}';
  const { entries, reason, confidence, risk } = parsePlanResponse(raw, scene());
  assert.equal(entries.length, 2);
  assert.deepEqual(entries[0], { atTick: 106, action: 'JumpLong', forObstacleId: 7, leadTicks: 2 });
  assert.deepEqual(entries[1], { atTick: 115, action: 'JumpShort', forObstacleId: 9, leadTicks: 1 });
  assert.equal(reason, 'group then single');
  assert.equal(confidence, 0.9);
  assert.equal(risk, 'low');
});

test('parsePlanResponse drops unknown obstacles and invalid actions', () => {
  const raw =
    '{"plan":[{"forObstacleId":999,"action":"JumpLong","atTick":106},' +
    '{"forObstacleId":7,"action":"Fly","atTick":106}]}';
  const { entries } = parsePlanResponse(raw, scene());
  assert.equal(entries.length, 0);
});

test('parsePlanResponse clamps confidence and defaults bad risk', () => {
  const over = parsePlanResponse('{"plan":[],"confidence":5,"risk":"banana"}', scene());
  assert.equal(over.confidence, 1);
  assert.equal(over.risk, 'med');
  const under = parsePlanResponse('{"plan":[],"confidence":-3}', scene());
  assert.equal(under.confidence, 0);
});

test('parsePlanResponse respects a valid but empty plan (no forced jump)', () => {
  const { entries } = parsePlanResponse('{"plan":[],"reason":"all clear"}', scene());
  assert.equal(entries.length, 0);
});

test('parsePlanResponse salvages one jump from prose when JSON fails', () => {
  const { entries, reason } = parsePlanResponse('I will JumpLong to be safe', scene());
  assert.equal(entries.length, 1);
  assert.equal(entries[0]?.action, 'JumpLong');
  assert.equal(entries[0]?.forObstacleId, 7); // nearest obstacle
  assert.equal(reason, 'text-fallback');
});

test('parsePlanResponse returns empty when JSON fails and no action is named', () => {
  const { entries } = parsePlanResponse('hmm not sure', scene());
  assert.equal(entries.length, 0);
});
