import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSessionManager } from '../src/session-manager.mjs';
import { openProfile } from '../src/profile.mjs';
import { createFakeEngine } from './helpers-fake-engine.mjs';

test('cleans up after 100 sequential sessions', async () => {
  const tempRoot = mkdtempSync(join(tmpdir(), 'seq-'));
  const engine = createFakeEngine();
  const manager = createSessionManager({ engine, tempRoot });
  let last;
  for (let i = 0; i < 100; i++) {
    await manager.withSession({ persist: false }, async ({ profile }) => { last = profile.dir; });
  }
  assert.deepEqual(manager.stats(), { activeSessions: 0, activeContexts: 0, cleanedSessions: 100 });
  assert.equal(engine.closed, 100);
  assert.deepEqual(readdirSync(tempRoot), []);
  openProfile(last, { persist: false }).close();
});
