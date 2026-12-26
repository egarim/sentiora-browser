// @ts-check
import {
  CANCEL_METHOD, ErrorCodes, RpcException, failure, isValidId, success,
} from './contracts.js';

/**
 * Bounded newline-delimited JSON-RPC server over byte streams.
 * @param {{
 *   input: NodeJS.ReadableStream,
 *   output: { write(chunk: string): unknown },
 *   handlers: Record<string, import('./contracts.js').Handler>,
 *   maxMessageBytes?: number,
 *   defaultDeadlineMs?: number,
 * }} opts
 * @returns {{ done: Promise<void> }} resolves when input ends and all requests settled
 */
export function serve({ input, output, handlers, maxMessageBytes = 1048576, defaultDeadlineMs = 30000 }) {
  /** @type {Map<string|number, (reason: 'cancel') => void>} */
  const inflight = new Map();
  /** @type {Promise<void>[]} */
  const pending = [];
  /** @type {Buffer[]} */
  let chunks = [];
  let size = 0;
  let overflow = false;

  /** @param {object} msg */
  const send = (msg) => { output.write(JSON.stringify(msg) + '\n'); };

  /** @param {string} text */
  function handleLine(text) {
    if (text.trim() === '') return;
    let msg;
    try { msg = JSON.parse(text); } catch {
      send(failure(null, ErrorCodes.PARSE_ERROR, 'Parse error'));
      return;
    }
    if (msg === null || typeof msg !== 'object' || Array.isArray(msg)) {
      send(failure(null, ErrorCodes.INVALID_REQUEST, 'Invalid Request'));
      return;
    }
    const hasId = Object.hasOwn(msg, 'id');
    const id = hasId && isValidId(msg.id) ? msg.id : null;
    const reply = (/** @type {object} */ m) => { if (hasId) send(m); };
    if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string' || (hasId && id === null)) {
      reply(failure(id, ErrorCodes.INVALID_REQUEST, 'Invalid Request'));
      return;
    }
    if (msg.method === CANCEL_METHOD) {
      const target = msg.params && msg.params.id;
      const cancel = inflight.get(target);
      if (cancel) cancel('cancel');
      if (hasId) send(success(id, null));
      return;
    }
    const handler = Object.hasOwn(handlers, msg.method) ? handlers[msg.method] : undefined;
    if (!handler) {
      reply(failure(id, ErrorCodes.METHOD_NOT_FOUND, `Method not found: ${msg.method}`));
      return;
    }
    if (!hasId) {
      // Notification: run, never respond.
      Promise.resolve().then(() => handler(msg.params, { signal: new AbortController().signal, id: /** @type {any} */ (null) })).catch(() => {});
      return;
    }
    if (inflight.has(id)) {
      send(failure(id, ErrorCodes.INVALID_REQUEST, 'Duplicate in-flight request id'));
      return;
    }
    const requested = msg.params && msg.params.deadlineMs;
    const deadlineMs = typeof requested === 'number' && requested > 0 ? requested : defaultDeadlineMs;
    const ac = new AbortController();
    pending.push(new Promise((resolve) => {
      let settled = false;
      /** @param {object} m */
      const finish = (m) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        inflight.delete(id);
        send(m);
        resolve();
      };
      const timer = setTimeout(() => {
        ac.abort();
        finish(failure(id, ErrorCodes.DEADLINE_EXCEEDED, 'Deadline exceeded'));
      }, deadlineMs);
      inflight.set(id, () => {
        ac.abort();
        finish(failure(id, ErrorCodes.REQUEST_CANCELLED, 'Request cancelled'));
      });
      Promise.resolve()
        .then(() => handler(msg.params, { signal: ac.signal, id }))
        .then(
          (result) => finish(success(id, result === undefined ? null : result)),
          (err) => {
            if (err instanceof RpcException) finish(failure(id, err.code, err.message, err.data));
            else finish(failure(id, ErrorCodes.INTERNAL_ERROR, 'Internal error'));
          },
        );
    }));
  }

  function tooLarge() {
    send(failure(null, ErrorCodes.MESSAGE_TOO_LARGE, `Message exceeds ${maxMessageBytes} bytes`));
  }

  /** Consume one complete line (without newline) from collected chunks. */
  function endLine() {
    if (overflow) {
      overflow = false;
    } else {
      handleLine(Buffer.concat(chunks).toString('utf8'));
    }
    chunks = [];
    size = 0;
  }

  /** @param {Buffer} buf */
  function onData(buf) {
    let start = 0;
    while (start < buf.length) {
      const nl = buf.indexOf(0x0a, start);
      const end = nl === -1 ? buf.length : nl;
      const part = buf.subarray(start, end);
      if (!overflow) {
        size += part.length;
        if (size > maxMessageBytes) {
          overflow = true;
          chunks = [];
          tooLarge();
        } else {
          chunks.push(part);
        }
      }
      if (nl === -1) break;
      endLine();
      start = nl + 1;
    }
  }

  const done = new Promise((resolve) => {
    input.on('data', (d) => onData(typeof d === 'string' ? Buffer.from(d) : d));
    input.on('end', async () => {
      if (size > 0 && !overflow) endLine();
      while (pending.length) await Promise.all(pending.splice(0));
      resolve(undefined);
    });
  });
  return { done: /** @type {Promise<void>} */ (done) };
}
