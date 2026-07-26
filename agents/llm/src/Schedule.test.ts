import assert from 'node:assert/strict';
import { test } from 'node:test';

import { Schedule, airborneWindow, SHORT_JUMP_TICKS, LONG_JUMP_TICKS } from './Schedule.ts';
import type { ScheduledAction } from '@dinoz/protocol';

const entry = (atTick: number, action: ScheduledAction['action'] = 'JumpLong'): ScheduledAction => ({
  atTick,
  action,
});

test('fires the scheduled action at exactly its apply-tick, nothing otherwise', () => {
  const s = new Schedule();
  s.merge([entry(22, 'JumpLong'), entry(40, 'JumpShort')], 0);
  assert.equal(s.actionForApplyTick(22)?.action, 'JumpLong');
  assert.equal(s.actionForApplyTick(40)?.action, 'JumpShort');
  assert.equal(s.actionForApplyTick(21), undefined);
  assert.equal(s.actionForApplyTick(23), undefined);
});

test('merge drops entries already in the past (below minApplyTick)', () => {
  const s = new Schedule();
  // A plan returns a tick or two late; entries at/before the current apply-tick
  // must be ignored, not applied retroactively.
  s.merge([entry(10), entry(15), entry(20)], 16);
  assert.equal(s.actionForApplyTick(10), undefined);
  assert.equal(s.actionForApplyTick(15), undefined);
  assert.equal(s.actionForApplyTick(20)?.action, 'JumpLong');
  assert.equal(s.size, 1);
});

test('a newer plan entry replaces an older one at the same apply-tick', () => {
  const s = new Schedule();
  s.merge([entry(30, 'JumpShort')], 0);
  s.merge([entry(30, 'JumpLong')], 0);
  assert.equal(s.actionForApplyTick(30)?.action, 'JumpLong');
  assert.equal(s.size, 1);
});

test('prune removes past apply-ticks, keeping bounded memory', () => {
  const s = new Schedule();
  s.merge([entry(5), entry(10), entry(15)], 0);
  s.prune(11);
  assert.equal(s.actionForApplyTick(5), undefined);
  assert.equal(s.actionForApplyTick(10), undefined);
  assert.equal(s.actionForApplyTick(15)?.action, 'JumpLong');
  assert.equal(s.size, 1);
});

test('hasUpcoming reports whether any action remains at/after a tick', () => {
  const s = new Schedule();
  s.merge([entry(50)], 0);
  assert.equal(s.hasUpcoming(50), true);
  assert.equal(s.hasUpcoming(51), false);
});

test('airborneWindow reflects the locked jump durations', () => {
  assert.equal(airborneWindow('JumpShort'), SHORT_JUMP_TICKS);
  assert.equal(airborneWindow('JumpLong'), LONG_JUMP_TICKS);
  assert.equal(airborneWindow('Idle'), 0);
  assert.ok(LONG_JUMP_TICKS > SHORT_JUMP_TICKS);
});
