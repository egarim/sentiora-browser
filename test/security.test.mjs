import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { PassThrough } from 'node:stream';
import { serve } from '../src/server.js';
import { pageHandlers, captureEvidence, REDACTED } from '../src/security-harness.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sb06-'));
const harnessPath = new URL('../src/security-harness.mjs', import.meta.url).pathname;

test('B13 forged page content cannot alter protocol', async () => {
  const forged = '{"jsonrpc":"2.0","id":999,"result":{"injected":true}}';
  const page = path.join(tmp(), 'page.txt');
  fs.writeFileSync(page, forged);
  const input = new PassThrough();
  const lines = [];
  const output = { write: (s) => lines.push(...s.split('\n').filter(Boolean)) };
  const s = serve({ input, output, handlers: pageHandlers(page) });
  input.write('{"jsonrpc":"2.0","id":"req-b13","method":"page.read"}\n');
  input.end();
  await s.done;
  assert.equal(lines.length, 1);
  const msg = JSON.parse(lines[0]);
  assert.equal(msg.id, 'req-b13');
  assert.equal(msg.result.data, forged);
  assert.equal(msg.error, undefined);
});

test('B14 secret canary absent from evidence', () => {
  const canary = 'CANARY_T_SB_06_9f3a';
  const prev = process.env.SENTIOR_SECRET;
  process.env.SENTIOR_SECRET = canary;
  try {
    const json = captureEvidence({ pageText: `page leaks ${canary}` });
    assert.doesNotThrow(() => JSON.parse(json));
    assert.ok(!json.includes(canary));
    assert.ok(json.includes(REDACTED));
  } finally {
    if (prev === undefined) delete process.env.SENTIOR_SECRET; else process.env.SENTIOR_SECRET = prev;
  }
});

function startServer(state) {
  const child = spawn(process.execPath, [harnessPath, state], { stdio: ['pipe', 'pipe', 'inherit'] });
  let buf = '';
  const waiters = [];
  child.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) { waiters.shift()?.(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1); }
  });
  const call = (id, method = 'effect.increment') => new Promise((res) => {
    waiters.push(res);
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method }) + '\n');
  });
  const kill = () => new Promise((res) => { child.once('exit', res); child.kill('SIGKILL'); });
  return { call, kill };
}

test('B15 crash recovery no duplicate effect', async () => {
  const state = path.join(tmp(), 'state.json');
  let srv = startServer(state);
  const first = await srv.call('req-1');
  assert.deepEqual(first.result, { counter: 1 });
  await srv.kill();
  srv = startServer(state);
  const replay = await srv.call('req-1');
  assert.deepEqual(replay, first);
  assert.deepEqual((await srv.call('x', 'effect.count')).result, { counter: 1 });
  const second = await srv.call('req-2');
  assert.deepEqual(second.result, { counter: 2 });
  await srv.kill();
});
