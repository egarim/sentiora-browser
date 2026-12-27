import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRegistry, selectEngine, EngineError } from '../src/engines/registry.mjs';

const registry = createRegistry({
  engines: [{ id: 'x', enabled: true, capabilities: { network: { verified: false }, navigation: { verified: true } } }],
});

test('denies an unverified capability', () => {
  assert.throws(() => selectEngine({ registry, requested: 'x', requiredCapabilities: ['network'] }), (e) => e instanceof EngineError && e.code === 'CAPABILITY_DENIED');
  assert.throws(() => selectEngine({ registry, requested: 'x', requiredCapabilities: ['unknown'] }), (e) => e.code === 'CAPABILITY_DENIED');
});

test('selects an engine whose required capabilities are verified', () => {
  assert.deepEqual(selectEngine({ registry, requested: 'x', requiredCapabilities: ['navigation'] }), { engineId: 'x', autoSelect: false });
});
