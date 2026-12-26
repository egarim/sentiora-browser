import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSessionManager } from '../src/session-manager.mjs';
import { openProfile } from '../src/profile.mjs';
import { createFakeEngine } from './helpers-fake-engine.mjs';

test('cleans up after 10 concurrent sessions', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'con-'));
  const profRoot = mkdtempSync(join(tmpdir(), 'conp-'));
  const engine = createFakeEngine();
  const manager = createSessionManager({ engine, tempRoot });
  const dirs = Array.from({ length: 10 }, (_, i) => join(profRoot, `p${i}`));
  let peak = 0;
  await Promise.all(dirs.map((profileDir) => manager.withSession({ persist: true, profileDir }, async () => {
    peak = Math.max(peak, manager.stats().activeSessions);
    await new Promise((r) => setTimeout(r, 10));
  })));
  assert.equal(peak, 10);
  assert.deepEqual(manager.stats(), { activeSessions: 0, activeContexts: 0, cleanedSessions: 10 });
  assert.equal(engine.closed, 10);
  assert.deepEqual(readdirSync(tempRoot), []);
  for (const d of dirs) openProfile(d, { persist: true }).close();
});
