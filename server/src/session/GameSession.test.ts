import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_CONFIG } from '../core/Config.ts';
import { GameSession } from './GameSession.ts';

/** No obstacles during these tests so we isolate the player/replay behaviour. */
const QUIET = { ...DEFAULT_CONFIG, minSpawnGap: 10000, maxSpawnGap: 10000, shortJumpTicks: 1, longJumpTicks: 2 };

test('session floats for the full committed jump then lands', () => {
  const sent: string[] = [];
  const session = new GameSession('test', { autoStart: false, config: QUIET });
  session.attach({ send: (data) => sent.push(data) });

  session.onAction({ action: 'JumpLong' }); // 2-tick float
  assert.equal(session.step().player.y, 1, 'airborne tick 1');
  session.onAction({ action: 'Idle' }); // released
  assert.equal(session.step().player.y, 1, 'airborne tick 2 (committed)');
  assert.equal(session.step().player.y, 0, 'landed');

  const messages = sent.map((data) => JSON.parse(data) as { type: string });
  assert.equal(messages[0]?.type, 'welcome');
  assert.equal(messages[1]?.type, 'snapshot');
  assert.equal(messages.at(-1)?.type, 'snapshot');
});

test('a held action is NOT re-triggered until released (must release to re-jump)', () => {
  const session = new GameSession('held', { autoStart: false, config: QUIET });
  session.attach({ send: () => {} });

  // Hold JumpShort continuously — the session keeps the latest action buffered.
  session.onAction({ action: 'JumpShort' });
  assert.equal(session.step().player.y, 1, 'hops on first press');
  assert.equal(session.step().player.y, 0, 'no auto re-hop while still held');
  assert.equal(session.step().player.y, 0, 'still grounded until released');

  // Release, then press again → hops again.
  session.onAction({ action: 'Idle' });
  session.step();
  session.onAction({ action: 'JumpShort' });
  assert.equal(session.step().player.y, 1, 'hops again after release');
});
