import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_CONFIG } from '../core/Config.ts';
import { GameSession } from './GameSession.ts';

/** No obstacles during these tests so we isolate the player/jump behaviour. */
const QUIET = { ...DEFAULT_CONFIG, minSpawnGap: 10000, maxSpawnGap: 10000, shortJumpTicks: 1, longJumpTicks: 2 };

test('session floats for the full committed jump then lands', () => {
  const sent: string[] = [];
  const session = new GameSession('test', { autoStart: false, config: QUIET });
  session.attach({ send: (data) => sent.push(data) });

  session.onAction({ action: 'JumpLong' }); // 2-tick float
  assert.equal(session.step().player.y, 1, 'airborne tick 1');
  assert.equal(session.step().player.y, 1, 'airborne tick 2 (committed)');
  assert.equal(session.step().player.y, 0, 'landed');

  const messages = sent.map((data) => JSON.parse(data) as { type: string });
  assert.equal(messages[0]?.type, 'welcome');
  assert.equal(messages[1]?.type, 'snapshot');
  assert.equal(messages.at(-1)?.type, 'snapshot');
});

test('jumps are edge-triggered: one action = one jump, no held-key hover', () => {
  const session = new GameSession('edge', { autoStart: false, config: QUIET });
  session.attach({ send: () => {} });

  // A single JumpShort fires exactly one hop; the session rests at Idle after.
  session.onAction({ action: 'JumpShort' });
  assert.equal(session.step().player.y, 1, 'hops on the tick after the action');
  assert.equal(session.step().player.y, 0, 'no re-fire — action was consumed, rests at Idle');
  assert.equal(session.step().player.y, 0, 'stays grounded without a new action');

  // Each NEW action fires its own jump — no forced Idle in between (agent-friendly).
  session.onAction({ action: 'JumpShort' });
  assert.equal(session.step().player.y, 1, 'a fresh action hops again');
});

test('relays the driving action + opaque meta to other peers only', () => {
  const spectatorFrames: string[] = [];
  const driverFrames: string[] = [];
  const session = new GameSession('relay', { autoStart: false, config: QUIET });

  const spectator = { send: (d: string) => spectatorFrames.push(d) };
  const driver = { send: (d: string) => driverFrames.push(d) };
  session.attach(spectator, { spectator: true });
  session.attach(driver);

  session.onAction({ action: 'JumpLong' }, { meta: { kind: 'llm', note: 'hi' }, from: driver });

  const relayToSpectator = spectatorFrames
    .map((d) => JSON.parse(d) as { type: string; meta?: unknown })
    .find((m) => m.type === 'peerAction');
  assert.ok(relayToSpectator, 'spectator receives the peerAction relay');
  assert.deepEqual(relayToSpectator?.meta, { kind: 'llm', note: 'hi' }, 'opaque meta relayed verbatim');

  // The driver that produced the action does NOT get its own action echoed back.
  const echoed = driverFrames
    .map((d) => JSON.parse(d) as { type: string })
    .some((m) => m.type === 'peerAction');
  assert.equal(echoed, false, 'sender is not echoed its own action');
});
