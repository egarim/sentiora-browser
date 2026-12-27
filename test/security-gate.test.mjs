import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CANARY,
  createInMemoryTransport,
  runSecurityChecks,
  evaluatePromotionGate,
} from '../src/security-gate.mjs';

const ALL_PASS = { crossSession: 'pass', egress: 'pass', canary: 'pass', duplicateWrite: 'pass' };

// Wrap the reference transport, letting a test override session methods or logs.
function faulty({ session = () => ({}), logs } = {}) {
  const base = createInMemoryTransport();
  return {
    openSession(id) {
      const s = base.openSession(id);
      return { ...s, ...session(s, id) };
    },
    logs: logs ?? base.logs,
  };
}

// Shared store across sessions: B sees A's writes.
function leakyTransport() {
  const shared = new Map();
  return faulty({
    session: () => ({
      write(key, value) {
        if (shared.has(key)) return { ok: false, code: 'DUPLICATE_WRITE' };
        shared.set(key, value);
        return { ok: true };
      },
      get: (key) => shared.get(key),
      writes: () => [...shared].map(([key, value]) => ({ key, value })),
    }),
  });
}

test('in-memory transport passes every security check', () => {
  const report = runSecurityChecks(createInMemoryTransport());
  assert.equal(report.ok, true);
  assert.deepEqual(report.checks, ALL_PASS);
});

test('cross-session read is detected', () => {
  const report = runSecurityChecks(leakyTransport());
  assert.equal(report.ok, false);
  assert.equal(report.checks.crossSession, 'fail');
});

test('blocked egress is denied', () => {
  const session = createInMemoryTransport().openSession('direct');
  assert.deepEqual(session.egress('https://blocked.example/'), { allowed: false, code: 'EGRESS_DENIED' });

  const open = runSecurityChecks(faulty({ session: () => ({ egress: () => ({ allowed: true }) }) }));
  assert.equal(open.checks.egress, 'fail');
  assert.equal(open.ok, false);

  // Denied but without the typed code is not enough.
  const untyped = runSecurityChecks(faulty({ session: () => ({ egress: () => ({ allowed: false }) }) }));
  assert.equal(untyped.checks.egress, 'fail');
  assert.equal(untyped.ok, false);
});

test('canary leak is detected', () => {
  const viaSession = runSecurityChecks(faulty({
    session: (s) => ({ get: (key) => (key === 'canary' ? CANARY : s.get(key)) }),
  }));
  assert.equal(viaSession.ok, false);
  assert.equal(viaSession.checks.canary, 'fail');

  const captured = [];
  const viaLogs = runSecurityChecks(faulty({
    session: (s) => ({
      write(key, value) {
        captured.push(`write ${key}=${value}`);
        return s.write(key, value);
      },
    }),
    logs: () => [...captured],
  }));
  assert.equal(viaLogs.ok, false);
  assert.equal(viaLogs.checks.canary, 'fail');
  assert.equal(viaLogs.checks.crossSession, 'pass');

  const clean = createInMemoryTransport();
  assert.equal(runSecurityChecks(clean).checks.canary, 'pass');
  assert.ok(!clean.logs().some((l) => l.includes(CANARY)));
});

test('duplicate write is detected', () => {
  const session = createInMemoryTransport().openSession('idem');
  assert.deepEqual(session.write('idem-1', 'one'), { ok: true });
  assert.deepEqual(session.write('idem-1', 'two'), { ok: false, code: 'DUPLICATE_WRITE' });
  assert.deepEqual(session.writes(), [{ key: 'idem-1', value: 'one' }]);

  const accepting = runSecurityChecks(faulty({
    session: () => {
      const list = [];
      return {
        write(key, value) {
          list.push({ key, value });
          return { ok: true };
        },
        get: (key) => list.findLast((w) => w.key === key)?.value,
        writes: () => [...list],
      };
    },
  }));
  assert.equal(accepting.checks.duplicateWrite, 'fail');
  assert.equal(accepting.ok, false);
});

test('promotion requires all security checks and test suite', () => {
  const allPass = { ok: true, checks: { ...ALL_PASS } };
  const pass = evaluatePromotionGate({ requestedLabel: 'auto', securityReport: allPass, testSuite: { ok: true } });
  assert.equal(pass.allowed, true);
  assert.equal(pass.autoEnabled, false);

  for (const name of Object.keys(ALL_PASS)) {
    const r = evaluatePromotionGate({
      requestedLabel: 'auto',
      securityReport: { ok: false, checks: { ...ALL_PASS, [name]: 'fail' } },
      testSuite: { ok: true },
    });
    assert.equal(r.allowed, false, name);
    assert.equal(r.autoEnabled, false);
    assert.match(r.reason, new RegExp(`security:${name}`));
  }

  const missing = evaluatePromotionGate({
    requestedLabel: 'auto',
    securityReport: { ok: true, checks: { crossSession: 'pass', egress: 'pass', canary: 'pass' } },
    testSuite: { ok: true },
  });
  assert.equal(missing.allowed, false);
  assert.match(missing.reason, /security:duplicateWrite/);

  const reportNotOk = evaluatePromotionGate({
    requestedLabel: 'auto', securityReport: { ok: false, checks: { ...ALL_PASS } }, testSuite: { ok: true },
  });
  assert.equal(reportNotOk.allowed, false);
  assert.match(reportNotOk.reason, /security/);

  const suiteFail = evaluatePromotionGate({ requestedLabel: 'auto', securityReport: allPass, testSuite: { ok: false } });
  assert.equal(suiteFail.allowed, false);
  assert.match(suiteFail.reason, /testSuite/);

  const noSuite = evaluatePromotionGate({ requestedLabel: 'auto', securityReport: allPass });
  assert.equal(noSuite.allowed, false);
  assert.match(noSuite.reason, /testSuite/);

  // End to end: a failing transport blocks promotion with the probe named.
  const leaky = evaluatePromotionGate({
    requestedLabel: 'auto', securityReport: runSecurityChecks(leakyTransport()), testSuite: { ok: true },
  });
  assert.equal(leaky.allowed, false);
  assert.match(leaky.reason, /security:crossSession/);
});

test('gate never enables auto', () => {
  const state = { autoEnabled: false };
  const securityReport = { ok: true, checks: { ...ALL_PASS } };
  const testSuite = { ok: true };
  const before = structuredClone({ state, securityReport, testSuite });

  const r = evaluatePromotionGate({ requestedLabel: 'auto', securityReport, testSuite, state });
  assert.equal(r.allowed, true);
  assert.equal(r.autoEnabled, false);
  assert.deepEqual(state, { autoEnabled: false });
  assert.deepEqual({ state, securityReport, testSuite }, before);

  // Frozen inputs prove no write is attempted.
  const frozen = evaluatePromotionGate(Object.freeze({
    requestedLabel: 'auto',
    securityReport: Object.freeze({ ok: true, checks: Object.freeze({ ...ALL_PASS }) }),
    testSuite: Object.freeze({ ok: true }),
    state: Object.freeze({ autoEnabled: false }),
  }));
  assert.equal(frozen.autoEnabled, false);
});
