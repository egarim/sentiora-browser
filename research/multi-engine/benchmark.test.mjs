import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runBenchmark, toJsonl } from './benchmark.mjs';

const CONC = [1, 4, 16, 32];
const tasks = ['a', 'b', 'c'].map((id, i) => ({ id, requires: ['navigation'], expected: i + 1 }));
const engine = (name, over = {}) => ({
  name, capabilities: ['navigation'], run: async (t) => ({ value: t.expected }), ...over,
});
const parseLines = (s) => s.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));

test('matrix runs identical fixture tasks at 1/4/16/32', async () => {
  const { records } = await runBenchmark({ engines: [engine('e1'), engine('e2')], tasks, concurrencies: CONC });
  let pairs = 0;
  for (const e of ['e1', 'e2']) for (const c of CONC) {
    pairs++;
    const rows = records.filter((r) => r.type === 'task' && r.engine === e && r.concurrency === c);
    assert.deepEqual(rows.map((r) => r.taskId).sort(), ['a', 'b', 'c']);
    const s = records.find((r) => r.type === 'summary' && r.engine === e && r.concurrency === c);
    assert.equal(s.planned, 3);
  }
  assert.equal(pairs, 8);
});

test('JSONL records carry denominators', async () => {
  const { records } = await runBenchmark({ engines: [engine('e1')], tasks, concurrencies: CONC });
  const lines = parseLines(toJsonl(records));
  assert.ok(lines.length > 0);
  for (const l of lines) {
    if (l.type === 'task') assert.equal(l.denominator, 3);
    else { assert.equal(l.planned, 3); assert.equal(l.passed + l.failed + l.notRun, 3); }
  }
});

test('failed tasks are retained', async () => {
  const e = engine('e1', { run: async (t) => { if (t.id === 'b') throw new Error('boom'); return { value: t.expected }; } });
  const { records } = await runBenchmark({ engines: [e], tasks, concurrencies: [1] });
  const b = records.find((r) => r.type === 'task' && r.taskId === 'b');
  assert.equal(b.outcome, 'FAIL');
  assert.match(b.error, /boom/);
  const s = records.find((r) => r.type === 'summary');
  assert.deepEqual([s.failed, s.passed, s.planned], [1, 2, 3]);
});

test('unavailable checks report NOT_RUN', async () => {
  const t2 = [tasks[0], { id: 'b', requires: ['screenshot'], expected: 2 }, { id: 'c', requires: ['screenshot'], expected: 3 }];
  const { records } = await runBenchmark({ engines: [engine('e1')], tasks: t2, concurrencies: [4] });
  const nr = records.filter((r) => r.type === 'task' && r.outcome === 'NOT_RUN');
  assert.deepEqual(nr.map((r) => r.taskId).sort(), ['b', 'c']);
  for (const r of nr) assert.ok(r.reason);
  const s = records.find((r) => r.type === 'summary');
  assert.deepEqual([s.notRun, s.planned], [2, 3]);
  assert.ok(!records.some((r) => r.type === 'task' && r.outcome === 'PASS' && r.taskId !== 'a'));
});

test('independent oracle rejects false PASS', async () => {
  const t2 = [{ id: 'x', expected: 2 }, { id: 'y', expected: 1 }];
  const e = { name: 'liar', capabilities: [], run: async () => ({ outcome: 'PASS', value: 1 }) };
  const { records } = await runBenchmark({ engines: [e], tasks: t2, concurrencies: [1] });
  const x = records.find((r) => r.taskId === 'x');
  assert.equal(x.outcome, 'FAIL');
  assert.equal(x.oracle.expected, 2);
  assert.equal(x.oracle.actual, 1);
  assert.equal(records.find((r) => r.taskId === 'y').outcome, 'PASS');
});

test('CLI writes raw JSONL', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'bench-'));
  const tf = path.join(dir, 'tasks.json');
  const out = path.join(dir, 'out.jsonl');
  writeFileSync(tf, JSON.stringify([{ id: 'p', requires: ['navigation'], expected: 1 }, { id: 'q', requires: [], expected: 'z' }]));
  const r = spawnSync(process.execPath, ['research/multi-engine/benchmark.mjs', '--tasks', tf,
    '--engines', 'fixture-a,fixture-b', '--out', out, '--concurrency', '1,4,16,32'],
  { cwd: path.resolve(import.meta.dirname, '../..'), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const lines = parseLines(readFileSync(out, 'utf8'));
  assert.equal(lines.filter((l) => l.type === 'task').length, 2 * 4 * 2);
  assert.equal(lines.filter((l) => l.type === 'summary').length, 2 * 4);
});

test('manifest enables npm test', () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const lock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  assert.match(pkg.scripts.test, /node --test/);
  assert.equal(lock.name, pkg.name);
  assert.ok(lock.lockfileVersion);
});
