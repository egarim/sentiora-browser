import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectEngine, EngineError } from '../src/engines/registry.mjs';

test('defaults to chromium with auto-select off', () => {
  assert.deepEqual(selectEngine({}), { engineId: 'chromium', autoSelect: false });
});

test('refuses an unavailable engine when auto-select is off', () => {
  assert.throws(() => selectEngine({ requested: 'blood' }), (e) => e instanceof EngineError && e.code === 'ENGINE_UNAVAILABLE');
});
