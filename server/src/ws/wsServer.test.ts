import assert from 'node:assert/strict';
import { test } from 'node:test';

import { seatFor } from './seating.ts';

/**
 * Seating is a pure function of (server mode, connection role). This is the
 * property that removed the session races: the seat can't be negotiated at
 * runtime, so a driver and spectator can never disagree or "steal" the seat.
 */

test('human mode: a human drives, an agent spectates', () => {
  assert.equal(seatFor('human', 'human', false), 'driver');
  assert.equal(seatFor('human', 'agent', false), 'spectator');
});

test('llm mode: an agent drives, a human (browser) spectates', () => {
  assert.equal(seatFor('llm', 'agent', false), 'driver');
  assert.equal(seatFor('llm', 'human', false), 'spectator');
});

test('the client spectator flag can only demote, never claim the driver seat', () => {
  assert.equal(seatFor('human', 'human', true), 'spectator', 'explicit spectator demotes a would-be driver');
  assert.equal(seatFor('llm', 'human', false), 'spectator', 'wrong role never drives, flag or not');
});
