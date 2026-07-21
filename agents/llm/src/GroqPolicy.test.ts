import assert from 'node:assert/strict';
import { test } from 'node:test';

import { actionFromModelText } from './GroqPolicy.ts';

test('extracts only valid protocol actions from LLM output', () => {
  assert.deepEqual(actionFromModelText('JumpShort'), { action: 'JumpShort' });
  assert.deepEqual(actionFromModelText('I choose JumpLong now.'), { action: 'JumpLong' });
  assert.deepEqual(actionFromModelText('{"action":"Idle"}'), { action: 'Idle' });
  assert.deepEqual(actionFromModelText('Leap'), { action: 'Idle' });
});
