// @ts-check
/**
 * Bounded browser actions over refs bound to a document revision.
 * Engine-agnostic: talks to a driver, verifies outcomes by reading page state
 * back, never retries a dispatched action, and fails with typed errors.
 *
 * Driver contract:
 *   revision(): number                      current document revision
 *   resolve(selector): string[]             element ids matching selector
 *   dispatch(kind, elementId|null, args)    send exactly one input/wait command
 *   read(elementId): {value, selected, scrollTop, keys}
 *   exists(selector): boolean
 *   effects(): number                       monotonic DOM mutation/navigation/event count
 */

export const ActionErrorCodes = Object.freeze({
  STALE_REF: 'stale_ref',
  AMBIGUOUS_REF: 'ambiguous_ref',
  TIMEOUT: 'timeout',
  OUTCOME_UNVERIFIED: 'outcome_unverified',
});

export class ActionError extends Error {
  /** @param {string} code @param {string} message @param {{ref: unknown} & Record<string, unknown>} data */
  constructor(code, message, data) {
    super(message);
    this.name = 'ActionError';
    this.code = code;
    this.data = data;
  }
}

const DEFAULT_TIMEOUT_MS = 1000;
const POLL_MS = 5;
const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** Poll until check() is truthy or timeoutMs elapses. */
async function poll(check, timeoutMs) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    if (await check()) return true;
    if (Date.now() >= end) return false;
    await sleep(POLL_MS);
  }
}

/** @param {any} driver */
export function createActions(driver) {
  /** Mint a ref bound to the current document revision. */
  const mintRef = (/** @type {string} */ selector) => ({ selector, revision: driver.revision() });

  function resolveRef(ref) {
    if (!ref || typeof ref.selector !== 'string' || typeof ref.revision !== 'number') {
      throw new ActionError(ActionErrorCodes.STALE_REF, 'invalid ref', { ref, revision: ref?.revision });
    }
    const current = driver.revision();
    if (ref.revision !== current) {
      throw new ActionError(ActionErrorCodes.STALE_REF, `ref minted at revision ${ref.revision}, document is at ${current}`, { ref, revision: ref.revision, currentRevision: current });
    }
    const ids = driver.resolve(ref.selector);
    if (ids.length === 0) {
      throw new ActionError(ActionErrorCodes.STALE_REF, 'ref no longer resolves to an element', { ref, revision: ref.revision });
    }
    if (ids.length > 1) {
      throw new ActionError(ActionErrorCodes.AMBIGUOUS_REF, `ref resolves to ${ids.length} elements`, { ref, revision: ref.revision, matches: ids.length });
    }
    return ids[0];
  }

  /** Dispatch once, then verify by polling; never re-dispatch. */
  async function run(kind, ref, args, verify, timeoutMs, failCode = ActionErrorCodes.TIMEOUT) {
    const id = resolveRef(ref);
    await driver.dispatch(kind, id, args);
    const ok = await poll(() => verify(id), timeoutMs);
    if (!ok) {
      throw new ActionError(failCode, `${kind} outcome not observed within ${timeoutMs}ms`, { ref, revision: ref.revision, action: kind });
    }
    return { ok: true, action: kind, ref };
  }

  return {
    mintRef,

    async click(ref, { timeoutMs = DEFAULT_TIMEOUT_MS, expect } = {}) {
      const id = resolveRef(ref);
      const before = driver.effects();
      await driver.dispatch('click', id, {});
      const verify = expect
        ? () => driver.exists(expect)
        : () => driver.effects() > before;
      if (await poll(verify, expect ? timeoutMs : Math.min(timeoutMs, 50))) return { ok: true, action: 'click', ref };
      // With an expected outcome, absence is a timeout; without one, the click had no observable effect.
      throw new ActionError(
        expect ? ActionErrorCodes.TIMEOUT : ActionErrorCodes.OUTCOME_UNVERIFIED,
        expect ? `click outcome ${expect} not observed within ${timeoutMs}ms` : 'click accepted but produced no observable effect',
        { ref, revision: ref.revision, action: 'click' },
      );
    },

    fill: (ref, text, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) =>
      run('fill', ref, { text }, (id) => driver.read(id).value === text, timeoutMs),

    select: (ref, option, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) =>
      run('select', ref, { option }, (id) => driver.read(id).selected === option, timeoutMs),

    press: (ref, key, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) =>
      run('press', ref, { key }, (id) => (driver.read(id).keys ?? []).includes(key), timeoutMs),

    scroll: (ref, { x, y, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) =>
      run('scroll', ref, { x, y }, (id) => driver.read(id).scrollTop === y, timeoutMs),

    async wait(selector, { timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
      await driver.dispatch('wait', null, { selector });
      if (!(await poll(() => driver.exists(selector), timeoutMs))) {
        throw new ActionError(ActionErrorCodes.TIMEOUT, `wait for ${selector} timed out after ${timeoutMs}ms`, { ref: selector, action: 'wait' });
      }
      return { ok: true, action: 'wait', ref: selector };
    },
  };
}
