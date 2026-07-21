import assert from 'node:assert/strict';
import { test } from 'node:test';

test('heuristic agent workspace can consume the shared protocol package', async () => {
  const { isAction } = await import('@dinoz/protocol');
  assert.equal(isAction({ action: 'Idle' }), true);
});
