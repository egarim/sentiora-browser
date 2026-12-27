import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  LIGHTPANDA_DESCRIPTOR,
  createLightpandaProvider,
  probeLightpanda,
  registerLightpanda,
  validateLightpandaRequest,
  verifyLightpandaArtifact,
} from '../src/engine/lightpanda.mjs';
import { createEngineRegistry } from '../src/engines/registry.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha256 = (b) => createHash('sha256').update(b).digest('hex');

test('descriptor records pinned version, hash and license', () => {
  assert.equal(LIGHTPANDA_DESCRIPTOR.id, 'lightpanda');
  assert.equal(typeof LIGHTPANDA_DESCRIPTOR.version, 'string');
  assert.notEqual(LIGHTPANDA_DESCRIPTOR.version, 'latest');
  assert.match(LIGHTPANDA_DESCRIPTOR.version, /^\d+\.\d+\.\d+$/);
  assert.match(LIGHTPANDA_DESCRIPTOR.sha256, /^[a-f0-9]{64}$/);
  assert.equal(LIGHTPANDA_DESCRIPTOR.license, 'AGPL-3.0');
  assert.ok(Object.isFrozen(LIGHTPANDA_DESCRIPTOR));
});

test('verifier checks hash and license', () => {
  const bytes = Buffer.from('fixture');
  const descriptor = { ...LIGHTPANDA_DESCRIPTOR, sha256: sha256(bytes) };
  assert.deepEqual(verifyLightpandaArtifact({ bytes, descriptor }), { ok: true });

  const tampered = Buffer.from(bytes);
  tampered[0] ^= 1;
  assert.deepEqual(verifyLightpandaArtifact({ bytes: tampered, descriptor }), {
    ok: false,
    error: { code: 'HASH_MISMATCH' },
  });

  assert.deepEqual(verifyLightpandaArtifact({ bytes, descriptor: { ...descriptor, license: 'UNKNOWN' } }), {
    ok: false,
    error: { code: 'LICENSE_NOT_ALLOWED' },
  });
});

test('provider is off by default', () => {
  const saved = process.env.LIGHTPANDA_ENABLED;
  process.env.LIGHTPANDA_ENABLED = '1';
  try {
    assert.equal(createLightpandaProvider().enabled, false);
    assert.equal(createLightpandaProvider({ enabled: 'true' }).enabled, false);
    assert.equal(createLightpandaProvider({ enabled: true }).enabled, true);
  } finally {
    if (saved === undefined) delete process.env.LIGHTPANDA_ENABLED;
    else process.env.LIGHTPANDA_ENABLED = saved;
  }
});

test('disabled provider is not registered and Chromium stays default', async () => {
  const chromium = { probe: async () => ({ version: '1' }), start: async () => ({ engine: 'chromium' }) };
  const providers = registerLightpanda({ chromium }, createLightpandaProvider());
  assert.equal(providers.lightpanda, undefined);
  const registry = createEngineRegistry({ providers });
  assert.deepEqual(registry.available(), ['chromium']);
  assert.equal((await registry.select()).engine, 'chromium');
  await assert.rejects(registry.select('lightpanda'), { code: 'ENGINE_UNAVAILABLE' });
});

test('enabled provider without binary is unavailable in the registry', async () => {
  const missingPath = path.join(os.tmpdir(), `sentiora-no-lightpanda-${process.pid}-${Date.now()}`);
  const providers = registerLightpanda({}, createLightpandaProvider({ enabled: true, binaryPath: missingPath }));
  assert.ok(providers.lightpanda);
  const registry = createEngineRegistry({ providers });
  await assert.rejects(registry.select('lightpanda'), { code: 'ENGINE_UNAVAILABLE' });
  await assert.rejects(registry.select('lightpanda', { capabilities: ['screenshot'] }), {
    code: 'ENGINE_UNAVAILABLE',
  });
});

test('denies unsupported capabilities', async () => {
  const provider = createLightpandaProvider({ enabled: true });
  assert.equal(provider.supports('screenshot'), false);
  assert.equal(provider.supports('navigate'), true);
  assert.deepEqual(await provider.invoke('screenshot', {}), {
    ok: false,
    error: { code: 'UNSUPPORTED_CAPABILITY', capability: 'screenshot' },
  });
  assert.deepEqual(await provider.invoke('cdp.passthrough', {}), {
    ok: false,
    error: { code: 'UNSUPPORTED_CAPABILITY', capability: 'cdp.passthrough' },
  });
  const nav = await provider.invoke('navigate', { url: 'https://example.test' });
  assert.equal(nav.ok, false, 'never empty success');
  assert.equal(nav.error.code, 'NOT_IMPLEMENTED');
  assert.deepEqual(await createLightpandaProvider().invoke('navigate', {}), {
    ok: false,
    error: { code: 'LIGHTPANDA_DISABLED', capability: 'navigate' },
  });
});

test('rejects credentials, cookies, secrets and screenshots before launch', async () => {
  for (const [field, value] of [
    ['credentials', {}],
    ['cookies', []],
    ['secrets', {}],
    ['screenshot', true],
  ]) {
    assert.deepEqual(validateLightpandaRequest({ url: 'https://example.test', [field]: value }), {
      ok: false,
      error: { code: 'FORBIDDEN_INPUT', field },
    });
  }
  assert.deepEqual(validateLightpandaRequest({ url: 'https://example.test' }), { ok: true });
  assert.deepEqual(validateLightpandaRequest({ url: 'https://u:p@example.test' }), {
    ok: false,
    error: { code: 'FORBIDDEN_INPUT', field: 'credentials' },
  });
  const provider = createLightpandaProvider({ enabled: true });
  assert.deepEqual(await provider.invoke('navigate', { url: 'https://example.test', cookies: [] }), {
    ok: false,
    error: { code: 'FORBIDDEN_INPUT', field: 'cookies' },
  });
});

test('missing binary is NOT_RUN', () => {
  const missingPath = path.join(os.tmpdir(), `sentiora-no-lightpanda-${process.pid}-${Date.now()}`, 'lightpanda');
  assert.equal(existsSync(missingPath), false);
  let result;
  assert.doesNotThrow(() => {
    result = probeLightpanda({ binaryPath: missingPath });
  });
  assert.deepEqual(result, { status: 'NOT_RUN', reason: 'BINARY_MISSING' });
});

test('local file that fails the pinned hash is not trusted', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'sentiora-lp-bin-'));
  try {
    const bin = path.join(dir, 'lightpanda');
    writeFileSync(bin, 'not a real binary');
    assert.deepEqual(probeLightpanda({ binaryPath: bin }), { status: 'ERROR', reason: 'HASH_MISMATCH' });
    const descriptor = { ...LIGHTPANDA_DESCRIPTOR, sha256: sha256(Buffer.from('not a real binary')) };
    assert.equal(probeLightpanda({ binaryPath: bin, descriptor }).status, 'OK');
    assert.deepEqual(probeLightpanda({ binaryPath: 'https://example.invalid/lightpanda' }), {
      status: 'ERROR',
      reason: 'LOCAL_BINARY_REQUIRED',
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('sessions use isolated profile directories', async () => {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'sentiora-lp-work-'));
  try {
    const provider = createLightpandaProvider({ enabled: true, workDir: tempDir });
    const a = await provider.createSession();
    const b = await provider.createSession();
    assert.notEqual(a.profileDir, b.profileDir);
    for (const s of [a, b]) {
      assert.equal(path.relative(tempDir, s.profileDir).startsWith('..'), false);
      assert.ok(s.profileDir.startsWith(tempDir + path.sep));
      assert.ok(existsSync(s.profileDir));
    }
    await a.close();
    assert.equal(existsSync(a.profileDir), false);
    assert.ok(existsSync(b.profileDir));
    await b.close();
    assert.equal(existsSync(b.profileDir), false);
    await assert.rejects(createLightpandaProvider({ workDir: tempDir }).createSession(), {
      code: 'LIGHTPANDA_DISABLED',
    });
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
});

test('package test script includes new suite', () => {
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(pkg.scripts.test.includes('research/multi-engine/fixture.test.mjs'));
  assert.ok(pkg.scripts.test.includes('test/lightpanda.test.mjs'));
  const lockPath = path.join(root, 'package-lock.json');
  assert.ok(existsSync(lockPath));
  assert.doesNotMatch(readFileSync(lockPath, 'utf8'), /https?:\/\/[^"\s]*lightpanda/i);
});
