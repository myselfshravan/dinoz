import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_CONFIG } from '../core/Config.ts';
import { GameSession } from './GameSession.ts';

test('session broadcasts snapshots and replays its latest action without a timer', () => {
  const sent: string[] = [];
  const session = new GameSession('test', {
    autoStart: false,
    config: { ...DEFAULT_CONFIG, minSpawnGap: 1000, maxSpawnGap: 1000 },
  });
  session.attach({ send: (data) => sent.push(data) });
  session.onAction({ action: 'JumpLong' });

  assert.equal(session.step().player.y, 1);
  assert.equal(session.step().player.y, 1);
  assert.equal(session.step().player.y, 0);
  assert.equal(session.step().player.y, 1, 'the latest JumpLong is replayed after landing');

  const messages = sent.map((data) => JSON.parse(data) as { type: string });
  assert.equal(messages[0]?.type, 'welcome');
  assert.equal(messages[1]?.type, 'snapshot');
  assert.equal(messages.at(-1)?.type, 'snapshot');
});
