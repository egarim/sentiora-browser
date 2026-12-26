import test from 'node:test';
import assert from 'node:assert/strict';
import { BLOOD_MANIFEST, createBloodAdapter } from '../src/providers/blood/index.mjs';

test('records pinned Blood metadata', () => {
  assert.match(BLOOD_MANIFEST.version, /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
  assert.match(BLOOD_MANIFEST.sha256, /^[a-f0-9]{64}$/);
  assert.equal(typeof BLOOD_MANIFEST.license, 'string');
  assert.ok(BLOOD_MANIFEST.license.length > 0);
  assert.equal(BLOOD_MANIFEST.enabledByDefault, false);
});

test('is disabled by default', async () => {
  const adapter = createBloodAdapter();
  assert.equal(adapter.enabled, false);
  assert.deepEqual(await adapter.probe(), { status: 'NOT_RUN', code: 'BLOOD_DISABLED' });
});

test('reports missing binary as typed NOT_RUN', async () => {
  const adapter = createBloodAdapter({ enabled: true, binaryPath: 'test/fixtures/blood/absent-blood-bin' });
  const r = await adapter.probe();
  assert.equal(r.status, 'NOT_RUN');
  assert.equal(r.code, 'BLOOD_BINARY_MISSING');
});

test('rejects non-local binary paths', async () => {
  const adapter = createBloodAdapter({ enabled: true, binaryPath: 'https://example.invalid/blood' });
  assert.deepEqual(await adapter.probe(), { status: 'ERROR', code: 'LOCAL_BINARY_REQUIRED' });
});

test('does not forward credentials', async () => {
  const adapter = createBloodAdapter({
    enabled: true,
    credentials: { token: 's3cr3t' },
    env: { BLOOD_TOKEN: 's3cr3t' },
  });
  assert.ok(!JSON.stringify(adapter).includes('s3cr3t'));
  assert.ok(!JSON.stringify(await adapter.probe()).includes('s3cr3t'));
});

test('rejects unsupported capabilities with typed error', async () => {
  const adapter = createBloodAdapter({ enabled: true });
  assert.deepEqual(await adapter.invoke('cdp.passthrough'), {
    ok: false,
    error: { code: 'UNSUPPORTED_CAPABILITY', capability: 'cdp.passthrough' },
  });
});
