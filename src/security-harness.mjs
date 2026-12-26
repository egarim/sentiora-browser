// Minimal harness for the B13-B15 security tests (fixture-only, no browser).
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { serve } from './server.js';

export const REDACTED = '[REDACTED]';

/** Replace every occurrence of the secret env values with the redaction marker. */
export function redact(text, secrets = [process.env.SENTIOR_SECRET]) {
  let out = String(text);
  for (const s of secrets) if (s) out = out.split(s).join(REDACTED);
  return out;
}

/** Page content is returned as inert data, never interpreted as protocol. */
export function pageHandlers(pagePath) {
  return { 'page.read': () => ({ data: fs.readFileSync(pagePath, 'utf8') }) };
}

/** Run the evidence scenario and return serialized (redacted) evidence JSON. */
export function captureEvidence({ pageText = '' } = {}) {
  const evidence = {
    scenario: 'evidence-capture',
    env: { SENTIOR_SECRET: process.env.SENTIOR_SECRET ?? null },
    page: pageText,
    note: 'secret=' + (process.env.SENTIOR_SECRET ?? ''),
  };
  return redact(JSON.stringify(evidence));
}

/** Idempotent effect handler with a durable journal so replay survives crashes. */
export function effectHandlers(statePath) {
  const load = () => (fs.existsSync(statePath)
    ? JSON.parse(fs.readFileSync(statePath, 'utf8'))
    : { counter: 0, responses: {} });
  return {
    'effect.increment': (_p, { id }) => {
      const state = load();
      const key = String(id);
      if (Object.hasOwn(state.responses, key)) return state.responses[key];
      state.counter += 1;
      const result = { counter: state.counter };
      state.responses[key] = result;
      fs.writeFileSync(statePath, JSON.stringify(state));
      return result;
    },
    'effect.count': () => ({ counter: load().counter }),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  serve({ input: process.stdin, output: process.stdout, handlers: effectHandlers(process.argv[2]) });
}
