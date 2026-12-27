import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildMatrixRecord, classifyOutcome, discoverTests, runMatrix, STATUSES,
} from './platform-matrix.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));

function cli(args, env) {
  const r = spawnSync(process.execPath, ['test/platform-matrix.mjs', ...args], { cwd: root, env, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

function envWithout(name) {
  const env = { ...process.env };
  delete env[name];
  return env;
}

test('--platform reports os, arch and browser from SENTIORA_BROWSER', () => {
  const info = cli(['--platform'], { ...process.env, SENTIORA_BROWSER: 'chromium' });
  assert.equal(typeof info, 'object');
  assert.ok(info && !Array.isArray(info));
  assert.equal(info.os, process.platform);
  assert.equal(info.arch, process.arch);
  assert.equal(info.browser, 'chromium');
});

test('--platform reports not-installed when SENTIORA_BROWSER is unset', () => {
  const info = cli(['--platform'], envWithout('SENTIORA_BROWSER'));
  assert.equal(info.os, process.platform);
  assert.equal(info.arch, process.arch);
  assert.equal(info.browser, 'not-installed');
});

test('--list returns the discovered repository tests', () => {
  const list = cli(['--list'], process.env);
  assert.ok(Array.isArray(list));
  assert.ok(list.includes('research/multi-engine/fixture.test.mjs'));
  assert.ok(list.includes('test/platform-matrix.test.mjs'));
  assert.ok(!list.includes('test/platform-matrix.mjs'));
});

test('package.json test and test:matrix run the recorder', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  assert.ok(pkg.scripts.test.includes('node --test'));
  assert.ok(pkg.scripts.test.includes('research/multi-engine/benchmark.test.mjs'));
  assert.equal(pkg.scripts['test:matrix'], 'node test/platform-matrix.mjs --run');
});

test('buildMatrixRecord emits os, arch, browser, test and status', () => {
  const platform = { os: 'linux', arch: 'x64', browser: 'chromium' };
  const rec = buildMatrixRecord(platform, 'test/x.test.mjs', { ran: true, code: 0 });
  assert.deepEqual(rec, { os: 'linux', arch: 'x64', browser: 'chromium', test: 'test/x.test.mjs', status: 'PASS' });
  for (const key of ['os', 'arch', 'browser', 'test', 'status']) assert.ok(key in rec, key);
  assert.equal(buildMatrixRecord(platform, 't', { ran: true, code: 1 }).status, 'FAIL');
});

test('classifyOutcome maps exits to PASS, FAIL, BLOCKED and NOT_RUN', () => {
  assert.equal(classifyOutcome({ ran: true, code: 0 }), 'PASS');
  assert.equal(classifyOutcome({ ran: true, code: 1 }), 'FAIL');
  assert.equal(classifyOutcome({ ran: true, code: 13 }), 'FAIL');
  assert.equal(classifyOutcome({ ran: true, code: null }), 'FAIL');
  assert.equal(classifyOutcome({ ran: true, blocked: true, code: 1 }), 'BLOCKED');
  assert.equal(classifyOutcome({ ran: true, blocked: true, code: null }), 'BLOCKED');
  assert.equal(classifyOutcome({ ran: false }), 'NOT_RUN');
  assert.equal(classifyOutcome(undefined), 'NOT_RUN');
});

test('runMatrix writes one record per discovered test with an injected runner', async (t) => {
  const tests = discoverTests(root);
  assert.ok(tests.length > 1);
  const dir = mkdtempSync(join(tmpdir(), 'matrix-'));
  const env = { ...process.env, SENTIORA_BROWSER: 'chromium' };

  await t.test('passing runner yields PASS', async () => {
    const reportPath = join(dir, 'pass.json');
    const seen = [];
    const returned = await runMatrix({ root, env, reportPath, runner: (f) => { seen.push(f); return { ran: true, code: 0 }; } });
    const records = JSON.parse(readFileSync(reportPath, 'utf8'));
    assert.deepEqual(returned, records);
    assert.deepEqual(seen, tests);
    assert.equal(records.length, tests.length);
    assert.deepEqual(records.map((r) => r.test), tests);
    for (const r of records) {
      assert.equal(r.os, process.platform);
      assert.equal(r.arch, process.arch);
      assert.equal(r.browser, 'chromium');
      assert.ok(STATUSES.includes(r.status));
      assert.equal(r.status, 'PASS');
    }
  });

  await t.test('failing runner yields FAIL', async () => {
    const reportPath = join(dir, 'fail.json');
    await runMatrix({ root, env, reportPath, runner: () => ({ ran: true, code: 1 }) });
    const records = JSON.parse(readFileSync(reportPath, 'utf8'));
    assert.equal(records.length, tests.length);
    for (const r of records) assert.equal(r.status, 'FAIL');
  });

  await t.test('throwing runner yields BLOCKED and skipped tests yield NOT_RUN', async () => {
    const reportPath = join(dir, 'mixed.json');
    await runMatrix({ root, env, reportPath, limit: 1, runner: () => { throw new Error('unavailable'); } });
    const records = JSON.parse(readFileSync(reportPath, 'utf8'));
    assert.equal(records.length, tests.length);
    assert.equal(records[0].status, 'BLOCKED');
    for (const r of records.slice(1)) assert.equal(r.status, 'NOT_RUN');
    for (const r of records) assert.ok(STATUSES.includes(r.status));
  });
});
