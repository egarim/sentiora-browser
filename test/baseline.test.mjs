import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarize } from './baseline.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const harness = join(root, 'test', 'baseline.mjs');
const scenariosPath = join(root, 'research', 'multi-engine', 'scenarios.json');
const REQUIRED = ['fixture', 'status', 'p50_ms', 'p95_ms', 'memory_rss_kb', 'cpu_ms', 'versions', 'hardware'];

const scenarioIds = () => JSON.parse(readFileSync(scenariosPath, 'utf8')).scenarios.map((s) => s.id);

/** Run the harness CLI with no reachable browser binary and no network. */
function runHarness(args) {
  const dir = mkdtempSync(join(tmpdir(), 'sentiora-baseline-'));
  const output = join(dir, 'out.jsonl');
  const env = { ...process.env, PLAYWRIGHT_BROWSERS_PATH: join(dir, 'no-browsers') };
  const r = spawnSync(process.execPath, [harness, ...args(dir), '--output', output], { cwd: root, env, encoding: 'utf8' });
  const lines = r.status === 0 ? readFileSync(output, 'utf8').split('\n').filter(Boolean) : [];
  return { r, lines, records: lines.map((l) => JSON.parse(l)), dir };
}

function writeRunner(dir, name, source) {
  const path = join(dir, name);
  writeFileSync(path, source);
  return path;
}

test('writes one JSONL record per scenario with required fields', () => {
  const before = readFileSync(scenariosPath, 'utf8');
  const { r, lines, records } = runHarness(() => ['--provider', 'none']);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(readFileSync(scenariosPath, 'utf8'), before, 'scenarios.json must be unchanged');
  const ids = scenarioIds();
  assert.equal(lines.length, ids.length);
  assert.deepEqual(records.map((x) => x.fixture), ids);
  for (const rec of records) {
    for (const key of REQUIRED) assert.ok(key in rec, `${rec.fixture} missing ${key}`);
    assert.equal(rec.status, 'not_run');
    assert.equal(typeof rec.versions.node, 'string');
    assert.equal(typeof rec.hardware.arch, 'string');
  }
});

test('computes p50 and p95 from sample durations', () => {
  assert.deepEqual(summarize([10, 20, 30, 40, 50]), { p50_ms: 30, p95_ms: 50 });
  assert.deepEqual(summarize([50, 10, 40, 30, 20]), { p50_ms: 30, p95_ms: 50 });
  assert.deepEqual(summarize([7]), { p50_ms: 7, p95_ms: 7 });
  assert.throws(() => summarize([]));
});

test('keeps failing fixture record and continues', () => {
  const ids = scenarioIds();
  const failing = ids[1];
  const { r, records } = runHarness((dir) => ['--provider', 'chromium', '--runner', writeRunner(dir, 'throws.mjs',
    `export default async (s) => { if (s.id === ${JSON.stringify(failing)}) throw new Error('boom'); return { samples: [1, 2, 3] }; };\n`)]);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(records.map((x) => x.fixture), ids);
  const bad = records.find((x) => x.fixture === failing);
  assert.equal(bad.status, 'failed');
  assert.match(bad.error, /boom/);
  for (const rec of records.filter((x) => x.fixture !== failing)) assert.equal(rec.status, 'ok');
});

test('records Chromium as not_run when no run observed', () => {
  const ids = scenarioIds();
  const none = runHarness(() => ['--provider', 'chromium']);
  assert.equal(none.r.status, 0, none.r.stderr);
  assert.equal(none.records.length, ids.length);
  for (const rec of none.records) {
    assert.equal(rec.status, 'not_run');
    assert.equal(rec.p50_ms, null);
  }
  assert.ok(!none.records.some((x) => x.status === 'ok'));

  const empty = runHarness((dir) => ['--provider', 'chromium', '--runner',
    writeRunner(dir, 'empty.mjs', 'export default async () => ({ samples: [] });\n')]);
  assert.equal(empty.r.status, 0, empty.r.stderr);
  assert.ok(empty.records.every((x) => x.status === 'not_run'));

  const observed = runHarness((dir) => ['--provider', 'chromium', '--runner', writeRunner(dir, 'observed.mjs',
    "export const versions = { browser: 'stub' };\nexport default async (s, ctx) => { if (!ctx.baseUrl) throw new Error('no fixture'); return { samples: [4, 2, 8] }; };\n")]);
  assert.equal(observed.r.status, 0, observed.r.stderr);
  assert.equal(observed.records.length, ids.length);
  for (const rec of observed.records) {
    assert.equal(rec.status, 'ok');
    assert.equal(rec.p50_ms, 4);
    assert.equal(rec.p95_ms, 8);
    for (const key of ['p50_ms', 'p95_ms', 'memory_rss_kb', 'cpu_ms']) {
      assert.equal(typeof rec[key], 'number', key);
      assert.ok(Number.isFinite(rec[key]), key);
    }
    assert.equal(rec.versions.browser, 'stub');
  }
});

test('declares baseline script and chromium dev dependency', () => {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  assert.ok(pkg.scripts.test.includes('node --test'));
  for (const f of ['test/baseline.test.mjs', 'research/multi-engine/fixture.test.mjs', 'research/multi-engine/benchmark.test.mjs']) assert.ok(pkg.scripts.test.includes(f), f);
  const v = pkg.devDependencies && pkg.devDependencies['playwright-core'];
  assert.match(v, /^\d+\.\d+\.\d+$/);
  const entry = lock.packages['node_modules/playwright-core'];
  assert.ok(entry);
  assert.equal(entry.version, v);
  assert.equal(typeof entry.resolved, 'string');
  assert.ok(entry.resolved.length > 0);
  assert.equal(typeof entry.integrity, 'string');
  assert.ok(entry.integrity.length > 0);
  assert.equal(lock.packages[''].devDependencies['playwright-core'], v);
});
