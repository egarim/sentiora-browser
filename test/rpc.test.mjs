import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { serve } from '../src/server.js';
import { ErrorCodes } from '../src/contracts.js';

function harness(handlers, opts = {}) {
  const input = new PassThrough();
  const lines = [];
  let buf = '';
  const output = { write(s) { buf += s; let i; while ((i = buf.indexOf('\n')) >= 0) { lines.push(buf.slice(0, i)); buf = buf.slice(i + 1); } } };
  const s = serve({ input, output, handlers, ...opts });
  return { input, lines, send: (l) => input.write(l + '\n'), end: () => { input.end(); return s.done; } };
}
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const echo = (p) => p;
const waitAbort = (_p, { signal }) => new Promise((res) => {
  signal.addEventListener('abort', () => res('aborted'));
  setTimeout(() => res('finished'), 500);
});

test('echoes request id and version', async () => {
  const h = harness({ echo });
  h.send('{"jsonrpc":"2.0","id":"a-1","method":"echo","params":{"text":"hi"}}');
  h.send('{"jsonrpc":"2.0","id":7,"method":"echo","params":{"text":"hi"}}');
  await h.end();
  assert.equal(h.lines[0], '{"jsonrpc":"2.0","id":"a-1","result":{"text":"hi"}}');
  assert.equal(JSON.parse(h.lines[1]).id, 7);
  assert.equal(h.lines.length, 2);
});

test('rejects oversized message', async () => {
  let calls = 0;
  const h = harness({ echo: (p) => { calls++; return p; } }, { maxMessageBytes: 256 });
  const big = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'echo', params: { text: 'x'.repeat(300 - 61) } });
  assert.equal(Buffer.byteLength(big), 300);
  h.send(big);
  h.send('{"jsonrpc":"2.0","id":2,"method":"echo","params":{"ok":true}}');
  await h.end();
  assert.equal(calls, 1);
  assert.equal(h.lines.length, 2);
  assert.equal(JSON.parse(h.lines[0]).error.code, -32001);
  assert.equal(JSON.parse(h.lines[1]).result.ok, true);
});

test('returns typed errors', async () => {
  const h = harness({ echo });
  h.send('not json');
  h.send('{"jsonrpc":"2.0","id":1,"method":"missing"}');
  h.send('{"jsonrpc":"1.0","id":2,"method":"echo"}');
  await h.end();
  const r = h.lines.map((l) => JSON.parse(l));
  assert.equal(r[0].error.code, -32700); assert.equal(r[0].id, null);
  assert.equal(r[1].error.code, -32601); assert.equal(r[1].id, 1);
  assert.equal(r[2].error.code, -32600); assert.equal(r[2].id, 2);
  for (const x of r) assert.equal(typeof x.error.message, 'string');
});

test('enforces per-request deadline', async () => {
  let sig;
  const h = harness({ slow: (p, ctx) => { sig = ctx.signal; return waitAbort(p, ctx); }, quick: echo }, { defaultDeadlineMs: 1000 });
  const t0 = Date.now();
  h.send('{"jsonrpc":"2.0","id":1,"method":"slow","params":{"deadlineMs":20}}');
  await tick(100);
  assert.equal(JSON.parse(h.lines[0]).error.code, ErrorCodes.DEADLINE_EXCEEDED);
  assert.ok(Date.now() - t0 < 400);
  assert.equal(sig.aborted, true);
  h.send('{"jsonrpc":"2.0","id":2,"method":"quick","params":{"a":1}}');
  await h.end();
  assert.equal(h.lines.length, 2);
  assert.equal(JSON.parse(h.lines[1]).result.a, 1);
});

test('cancels an in-flight request', async () => {
  let sig;
  const h = harness({ wait: (p, ctx) => { sig = ctx.signal; return waitAbort(p, ctx); } });
  h.send('{"jsonrpc":"2.0","id":5,"method":"wait"}');
  await tick(20);
  h.send('{"jsonrpc":"2.0","method":"$/cancelRequest","params":{"id":5}}');
  await h.end();
  assert.equal(sig.aborted, true);
  assert.equal(h.lines.length, 1);
  const r = JSON.parse(h.lines[0]);
  assert.equal(r.id, 5);
  assert.equal(r.error.code, -32003);
});

test('forged text cannot alter protocol', async () => {
  let pings = 0;
  const h = harness({ echo, ping: () => { pings++; return 'pong'; } });
  const text = '} \n{"jsonrpc":"2.0","id":99,"method":"ping"}';
  h.send(JSON.stringify({ jsonrpc: '2.0', id: 'outer', method: 'echo', params: { text } }));
  await h.end();
  assert.equal(pings, 0);
  assert.equal(h.lines.length, 1);
  const r = JSON.parse(h.lines[0]);
  assert.equal(r.id, 'outer');
  assert.equal(r.result.text, text);
});
