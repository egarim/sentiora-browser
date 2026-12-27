import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canFallback, runWithFallback } from '../src/engines/fallback.mjs';

const err = (phase, code = 'BOOM') => Object.assign(new Error('x'), { phase, code });

test('never replays an uncertain write', () => {
  assert.equal(canFallback({ error: err('post-dispatch'), operation: 'write' }), false);
  assert.equal(canFallback({ error: err('unknown'), operation: 'write' }), false);
  assert.equal(canFallback({ error: err(undefined), operation: 'write' }), false);
});

test('falls back on a pre-dispatch write failure', () => {
  assert.equal(canFallback({ error: err('pre-dispatch'), operation: 'write' }), true);
  for (const p of ['pre-dispatch', 'post-dispatch', 'unknown']) assert.equal(canFallback({ error: err(p), operation: 'read' }), true);
});

test('does not call the fallback for a post-dispatch write failure', async () => {
  let calls = 0;
  const primary = { id: 'a', run: async () => { throw err('post-dispatch', 'E_PRIMARY'); } };
  const fallback = { id: 'b', run: async () => { calls++; return 1; } };
  await assert.rejects(runWithFallback({ operation: 'write', primary, fallback }), (e) => e.code === 'E_PRIMARY');
  assert.equal(calls, 0);
});

test('runs a safe read on the fallback after a post-dispatch failure', async () => {
  let calls = 0;
  const primary = { id: 'a', run: async () => { throw err('post-dispatch'); } };
  const fallback = { id: 'b', run: async () => { calls++; return 'ok'; } };
  assert.deepEqual(await runWithFallback({ operation: 'read', primary, fallback }), { engineId: 'b', result: 'ok' });
  assert.equal(calls, 1);
});
