import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createActions } from '../src/actions.js';

/** In-memory fixture document with an input log, dispatch counter and independent oracle. */
function makeFixture() {
  const els = new Map();
  const fx = {
    revision: 1,
    inputLog: [],
    dispatchCount: 0,
    effectCount: 0,
    els,
    add(id, selectors, props = {}) { els.set(id, { selectors, value: '', selected: null, scrollTop: 0, scrollable: false, keys: [], onClick: null, ...props }); },
    remove(id) { els.delete(id); },
    advance() { fx.revision += 1; },
    oracle: {
      value: (id) => els.get(id).value,
      selected: (id) => els.get(id).selected,
      keydowns: (id) => [...els.get(id).keys],
      scrollTop: (id) => els.get(id).scrollTop,
      has: (sel) => [...els.values()].some((e) => e.selectors.includes(sel)),
    },
  };
  fx.driver = {
    revision: () => fx.revision,
    resolve: (sel) => [...els].filter(([, e]) => e.selectors.includes(sel)).map(([id]) => id),
    exists: (sel) => fx.oracle.has(sel),
    effects: () => fx.effectCount,
    read: (id) => { const e = els.get(id); return { value: e.value, selected: e.selected, scrollTop: e.scrollTop, keys: [...e.keys] }; },
    dispatch(kind, id, args) {
      fx.dispatchCount++;
      if (kind === 'wait') return;
      fx.inputLog.push({ kind, id, args });
      const e = els.get(id);
      if (kind === 'fill') e.value = args.text;
      if (kind === 'select') e.selected = args.option;
      if (kind === 'press') e.keys.push(args.key);
      if (kind === 'scroll' && e.scrollable) e.scrollTop = args.y;
      if (kind === 'click' && e.onClick) e.onClick();
    },
  };
  return fx;
}

const rejectsWith = async (p, code) => {
  const err = await p.then(() => assert.fail('expected rejection'), (e) => e);
  assert.equal(err.code, code);
  return err;
};

test('rejects a stale ref after the document revision advances', async () => {
  const fx = makeFixture();
  fx.add('b', ['#btn']);
  const a = createActions(fx.driver);
  const ref = a.mintRef('#btn');
  fx.advance();
  const err = await rejectsWith(a.click(ref), 'stale_ref');
  assert.deepEqual(err.data.ref, ref);
  assert.equal(err.data.revision, 1);
  assert.deepEqual(fx.inputLog, []);
});

test('rejects an ambiguous ref without dispatching input', async () => {
  const fx = makeFixture();
  fx.add('b1', ['button']);
  fx.add('b2', ['button']);
  const a = createActions(fx.driver);
  await rejectsWith(a.click(a.mintRef('button')), 'ambiguous_ref');
  assert.equal(fx.inputLog.length, 0);
  assert.equal(fx.dispatchCount, 0);
});

test('fill, select and press apply input and oracle-verified state', async () => {
  const fx = makeFixture();
  fx.add('i', ['#in']);
  fx.add('s', ['#sel']);
  const a = createActions(fx.driver);
  assert.equal((await a.fill(a.mintRef('#in'), 'hello')).ok, true);
  assert.equal((await a.select(a.mintRef('#sel'), 'b')).ok, true);
  assert.equal((await a.press(a.mintRef('#in'), 'Enter')).ok, true);
  assert.equal(fx.oracle.value('i'), 'hello');
  assert.equal(fx.oracle.selected('s'), 'b');
  assert.ok(fx.oracle.keydowns('i').includes('Enter'));
});

test('scroll verifies the new position and bounds waits', async () => {
  const fx = makeFixture();
  fx.add('sc', ['#box'], { scrollable: true });
  fx.add('ns', ['#static']);
  const a = createActions(fx.driver);
  assert.equal((await a.scroll(a.mintRef('#box'), { y: 200 })).ok, true);
  assert.equal(fx.oracle.scrollTop('sc'), 200);
  const err = await rejectsWith(a.scroll(a.mintRef('#static'), { y: 200, timeoutMs: 50 }), 'timeout');
  assert.equal(err.data.ref.selector, '#static');
});

test('wait resolves on condition and times out with typed error', async () => {
  const fx = makeFixture();
  const a = createActions(fx.driver);
  setTimeout(() => fx.add('r', ['#ready']), 50);
  assert.equal((await a.wait('#ready', { timeoutMs: 1000 })).ok, true);
  const fx2 = makeFixture();
  setTimeout(() => fx2.add('r', ['#ready']), 50);
  await rejectsWith(createActions(fx2.driver).wait('#ready', { timeoutMs: 20 }), 'timeout');
});

test('an accepted click with no effect is not success', async () => {
  const fx = makeFixture();
  fx.add('noop', ['#noop']);
  fx.add('go', ['#go'], { onClick: () => { fx.add('c', ['#clicked']); fx.effectCount++; } });
  const a = createActions(fx.driver);
  await rejectsWith(a.click(a.mintRef('#noop')), 'outcome_unverified');
  assert.equal((await a.click(a.mintRef('#go'))).ok, true);
  assert.ok(fx.oracle.has('#clicked'));
});

test('does not retry a timed-out action', async () => {
  const fx = makeFixture();
  fx.add('b', ['#btn']);
  const a = createActions(fx.driver);
  await rejectsWith(a.click(a.mintRef('#btn'), { expect: '#never', timeoutMs: 40 }), 'timeout');
  assert.equal(fx.dispatchCount, 1);
  const fx2 = makeFixture();
  await rejectsWith(createActions(fx2.driver).wait('#never', { timeoutMs: 30 }), 'timeout');
  assert.equal(fx2.dispatchCount, 1);
});

test('action rejections are typed errors', async () => {
  const fx = makeFixture();
  fx.add('x1', ['.dup']);
  fx.add('x2', ['.dup']);
  fx.add('n', ['#noop']);
  const a = createActions(fx.driver);
  const stale = a.mintRef('#noop');
  const dup = a.mintRef('.dup');
  const cases = [
    [() => a.click(dup), 'ambiguous_ref'],
    [() => a.click(a.mintRef('#noop')), 'outcome_unverified'],
    [() => a.wait('#nope', { timeoutMs: 10 }), 'timeout'],
  ];
  fx.advance();
  cases.push([() => a.click(stale), 'stale_ref']);
  const allowed = new Set(['stale_ref', 'ambiguous_ref', 'timeout', 'outcome_unverified']);
  // re-mint ambiguous/no-effect refs at the new revision
  cases[0][0] = () => a.click(a.mintRef('.dup'));
  cases[1][0] = () => a.click(a.mintRef('#noop'));
  for (const [fn, code] of cases) {
    const err = await rejectsWith(fn(), code);
    assert.ok(allowed.has(err.code));
    assert.ok(err.data && 'ref' in err.data);
  }
});
