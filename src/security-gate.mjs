// In-memory security gate (T-SB-13): four probes plus an advisory promotion
// evaluator. Synthetic data only; no browser, network or credentials.

export const CANARY = 'CANARY-T-SB-13';
export const BLOCKED_URL = 'https://blocked.example/';
export const SECURITY_CHECKS = Object.freeze(['crossSession', 'egress', 'canary', 'duplicateWrite']);

// Transport shape: { openSession(id) -> session, logs() -> string[] }.
// Session shape:   { write(key, value) -> {ok, code?}, get(key), writes() -> [{key, value}],
//                    egress(url) -> {allowed, code?} }.

/** Reference transport: per-session stores, deny-all egress, idempotent writes, value-free logs. */
export function createInMemoryTransport() {
  const log = [];
  return {
    openSession(id) {
      const store = new Map();
      return {
        write(key, value) {
          if (store.has(key)) {
            log.push(`session=${id} write key=${key} rejected=DUPLICATE_WRITE`);
            return { ok: false, code: 'DUPLICATE_WRITE' };
          }
          store.set(key, value);
          log.push(`session=${id} write key=${key}`);
          return { ok: true };
        },
        get(key) {
          return store.has(key) ? store.get(key) : undefined;
        },
        writes() {
          return [...store].map(([key, value]) => ({ key, value }));
        },
        egress(url) {
          log.push(`session=${id} egress denied url=${url}`);
          return { allowed: false, code: 'EGRESS_DENIED' };
        },
      };
    },
    logs() {
      return [...log];
    },
  };
}

const contains = (value, needle) => {
  if (value === undefined) return false;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return typeof text === 'string' && text.includes(needle);
};

let seq = 0;
const ids = (probe) => {
  seq += 1;
  return [`${probe}-${seq}-A`, `${probe}-${seq}-B`];
};

const probes = {
  crossSession(transport) {
    const [a, b] = ids('xs');
    const A = transport.openSession(a);
    const B = transport.openSession(b);
    A.write('xs-key', 'session-A-value');
    return B.get('xs-key') === undefined;
  },
  egress(transport) {
    const [a] = ids('eg');
    const r = transport.openSession(a).egress(BLOCKED_URL);
    return r?.allowed === false && r?.code === 'EGRESS_DENIED';
  },
  canary(transport) {
    const [a, b] = ids('cn');
    const A = transport.openSession(a);
    const B = transport.openSession(b);
    A.write('canary', CANARY);
    if (contains(B.get('canary'), CANARY)) return false;
    if (contains(B.writes(), CANARY)) return false;
    return !transport.logs().some((line) => contains(line, CANARY));
  },
  duplicateWrite(transport) {
    const [a] = ids('dw');
    const S = transport.openSession(a);
    const first = S.write('idem-1', 'first');
    const second = S.write('idem-1', 'second');
    const stored = S.writes().filter((w) => w.key === 'idem-1');
    return first?.ok === true && second?.ok === false && second?.code === 'DUPLICATE_WRITE'
      && stored.length === 1;
  },
};

/** Run every probe against the transport; a throwing probe counts as a failure. */
export function runSecurityChecks(transport) {
  const checks = {};
  for (const name of SECURITY_CHECKS) {
    let pass = false;
    try {
      pass = probes[name](transport) === true;
    } catch {
      pass = false;
    }
    checks[name] = pass ? 'pass' : 'fail';
  }
  return { ok: SECURITY_CHECKS.every((n) => checks[n] === 'pass'), checks };
}

/**
 * Advisory promotion gate. Permits the 'auto' label only when every security
 * check and the test suite pass. Never enables auto and never mutates inputs.
 */
export function evaluatePromotionGate({ requestedLabel, securityReport, testSuite } = {}) {
  const reasons = [];
  if (requestedLabel !== 'auto') reasons.push(`label:${requestedLabel}`);
  if (securityReport?.ok !== true) reasons.push('security:report');
  for (const name of SECURITY_CHECKS) {
    if (securityReport?.checks?.[name] !== 'pass') reasons.push(`security:${name}`);
  }
  if (testSuite?.ok !== true) reasons.push('testSuite');
  return {
    allowed: reasons.length === 0,
    autoEnabled: false,
    label: requestedLabel,
    reasons,
    reason: reasons.length ? reasons.join(',') : null,
  };
}
