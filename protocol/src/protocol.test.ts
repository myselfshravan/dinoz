import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  isAction,
  isLlmDecisionMeta,
  ACTION_TYPES,
  type Action,
  type Snapshot,
  type ClientMessage,
  type ServerMessage,
  type ActionPlan,
  type LlmDecisionMeta,
} from './index.ts';

test('isAction accepts valid actions and rejects junk', () => {
  assert.equal(isAction({ action: 'JumpShort' }), true);
  assert.equal(isAction({ action: 'JumpLong' }), true);
  assert.equal(isAction({ action: 'Idle' }), true);
  assert.equal(isAction({ action: 'fly' }), false);
  assert.equal(isAction({ action: 3 }), false);
  assert.equal(isAction(null), false);
  assert.equal(isAction(undefined), false);
});

test('ACTION_TYPES covers exactly the locked action set', () => {
  assert.deepEqual([...ACTION_TYPES].sort(), ['Idle', 'JumpLong', 'JumpShort']);
});

test('a Snapshot can be constructed as a frozen, plain projection', () => {
  const snap: Snapshot = Object.freeze({
    tick: 7,
    player: { y: 1 },
    obstacles: [{ id: 1, x: 4, type: 'cactus' as const }],
    score: 3,
    gameOver: false,
  });
  assert.equal(snap.tick, 7);
  assert.equal(snap.player.y, 1);
  assert.equal(snap.obstacles[0]?.type, 'cactus');
});

test('message envelopes carry the right discriminant', () => {
  const c: ClientMessage = { type: 'action', action: { action: 'JumpShort' } };
  const s: ServerMessage = { type: 'snapshot', snapshot: { tick: 0, player: { y: 0 }, obstacles: [], score: 0, gameOver: false } };
  assert.equal(c.type, 'action');
  assert.equal(s.type, 'snapshot');
  const a: Action = { action: 'Idle' };
  assert.equal(a.action, 'Idle');
});

test('an ActionPlan binds actions to future ticks', () => {
  const plan: ActionPlan = {
    madeAtTick: 10,
    entries: [
      { atTick: 22, action: 'JumpLong', forObstacleId: 7, leadTicks: 2 },
      { atTick: 40, action: 'JumpShort', forObstacleId: 9 },
    ],
  };
  assert.equal(plan.entries[0]?.atTick, 22);
  assert.equal(plan.entries[0]?.action, 'JumpLong');
  // Actions are ordered by their target tick.
  assert.ok((plan.entries[1]?.atTick ?? 0) > (plan.entries[0]?.atTick ?? 0));
});

test('isLlmDecisionMeta recognizes an llm trace and rejects anything else', () => {
  const meta: LlmDecisionMeta = {
    kind: 'llm',
    plannedAtTick: 10,
    action: 'JumpLong',
    confidence: 0.9,
    risk: 'low',
  };
  assert.equal(isLlmDecisionMeta(meta), true);
  assert.equal(isLlmDecisionMeta({ kind: 'heuristic' }), false);
  assert.equal(isLlmDecisionMeta({ action: 'Idle' }), false);
  assert.equal(isLlmDecisionMeta(null), false);
  assert.equal(isLlmDecisionMeta(undefined), false);
  assert.equal(isLlmDecisionMeta('llm'), false);
});
