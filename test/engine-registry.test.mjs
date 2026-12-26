import test from 'node:test';
import assert from 'node:assert/strict';
import { ENGINE_NAMES, DEFAULT_ENGINE, createEngineRegistry, stampReceipt, EngineError } from '../src/engines/registry.mjs';

const fake = (engine, over = {}) => {
  const p = {
    started: 0,
    probe: async () => ({ version: '1.0' }),
    start: async () => { p.started++; return { engine }; },
    ...over,
  };
  return p;
};

test('lists engines and defaults to chromium', async () => {
  assert.deepEqual(ENGINE_NAMES, ['chromium', 'blood', 'lightpanda', 'auto']);
  assert.equal(DEFAULT_ENGINE, 'chromium');
  const reg = createEngineRegistry({ providers: { chromium: fake('chromium') } });
  assert.deepEqual(reg.list(), ENGINE_NAMES);
  assert.equal((await reg.select()).engine, 'chromium');
});

test('auto selects chromium and stamps receipt with actual engine', async () => {
  const reg = createEngineRegistry({ providers: { chromium: fake('chromium'), blood: fake('blood') } });
  const sel = await reg.select('auto');
  assert.equal(sel.actual, 'chromium');
  assert.equal(stampReceipt({ id: 'r1' }, sel).engine, 'chromium');
  const blood = await reg.select('blood');
  assert.equal(blood.actual, 'blood');
  assert.equal(stampReceipt({ id: 'r2' }, blood).engine, 'blood');
});

test('denies unknown engine and capability', async () => {
  const p = fake('chromium');
  const reg = createEngineRegistry({ providers: { chromium: p } });
  await assert.rejects(reg.select('nope'), (e) => e instanceof EngineError && e.code === 'UNKNOWN_ENGINE');
  await assert.rejects(reg.select('chromium', { capabilities: ['telepathy'] }), (e) => e instanceof EngineError && e.code === 'UNKNOWN_CAPABILITY');
  assert.equal(p.started, 0);
});

test('absent binary', async () => {
  const p = fake('chromium', { probe: async () => { throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' }); } });
  const reg = createEngineRegistry({ providers: { chromium: p } });
  await assert.rejects(reg.select(), (e) => e instanceof EngineError && e.code === 'ENGINE_UNAVAILABLE');
  assert.equal(p.started, 0);
});

test('version mismatch', async () => {
  const p = fake('chromium', { expectedVersion: '2.0' });
  const reg = createEngineRegistry({ providers: { chromium: p } });
  await assert.rejects(reg.select(), (e) => e.code === 'ENGINE_VERSION_MISMATCH');
  assert.equal(p.started, 0);
});

test('startup failure', async () => {
  const p = fake('chromium', { start: async () => { throw new Error('boom'); } });
  const reg = createEngineRegistry({ providers: { chromium: p } });
  await assert.rejects(reg.select(), (e) => e.code === 'ENGINE_START_FAILED');
});

test('unsupported but known capability is a typed error', async () => {
  const p = fake('lightpanda', { capabilities: ['navigate'] });
  const reg = createEngineRegistry({ providers: { lightpanda: p } });
  await assert.rejects(reg.select('lightpanda', { capabilities: ['screenshot'] }), (e) => e.code === 'UNSUPPORTED_CAPABILITY');
  assert.equal(p.started, 0);
});
