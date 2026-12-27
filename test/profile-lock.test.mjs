import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openProfile } from '../src/profile.mjs';

const fresh = () => join(mkdtempSync(join(tmpdir(), 'pl-')), 'p');

test('second open of a locked profile fails with PROFILE_LOCKED', () => {
  const dir = fresh();
  const h = openProfile(dir, { persist: true });
  assert.throws(() => openProfile(dir, { persist: true }), (e) => e.code === 'PROFILE_LOCKED');
  assert.throws(() => openProfile(dir), (e) => e.code === 'PROFILE_LOCKED');
  assert.ok(existsSync(dir));
  h.close();
  const h2 = openProfile(dir, { persist: true });
  h2.close();
});

test('profile data persists only when opted in', () => {
  for (const opts of [{ persist: false }, undefined]) {
    const dir = fresh();
    const h = openProfile(dir, opts);
    writeFileSync(join(h.dir, 'state.json'), '{"a":1}');
    h.close();
    assert.equal(existsSync(dir), false);
  }
  const dir = fresh();
  const h = openProfile(dir, { persist: true });
  writeFileSync(join(h.dir, 'state.json'), '{"a":1}');
  h.close();
  const h2 = openProfile(dir, { persist: true });
  assert.equal(readFileSync(join(h2.dir, 'state.json'), 'utf8'), '{"a":1}');
  h2.close();
  rmSync(dir, { recursive: true, force: true });
});
