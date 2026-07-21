import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseClientMessage } from './protocol.ts';

test('parses valid hello and action wire messages', () => {
  assert.deepEqual(parseClientMessage('{"type":"hello","role":"agent","sessionId":"training"}'), {
    ok: true,
    message: { type: 'hello', role: 'agent', sessionId: 'training' },
  });
  assert.deepEqual(parseClientMessage('{"type":"action","action":{"action":"JumpLong"}}'), {
    ok: true,
    message: { type: 'action', action: { action: 'JumpLong' } },
  });
});

test('rejects malformed and invalid wire messages', () => {
  assert.equal(parseClientMessage('{oops').ok, false);
  assert.equal(parseClientMessage('{"type":"action","action":{"action":"fly"}}').ok, false);
  assert.equal(parseClientMessage('{"type":"hello","role":"robot"}').ok, false);
});
