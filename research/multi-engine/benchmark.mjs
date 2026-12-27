import { readFileSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const CONCURRENCIES = Object.freeze([1, 4, 16, 32]);

// Engine shape: { name, capabilities: string[], run(task) -> {value} }.
// Task shape:   { id, requires?: string[], expected: any }.

async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// Independent oracle: judges only from the scenario expectation and the
// engine's reported value, never from the engine's own PASS claim.
export function oracleJudge(task, reported) {
  const pass = isDeepStrictEqual(reported, task.expected);
  return { pass, expected: task.expected, actual: reported };
}

async function runTask(engine, task, concurrency, denominator) {
  const base = { type: 'task', engine: engine.name, concurrency, taskId: task.id, denominator };
  const missing = (task.requires ?? []).filter((c) => !(engine.capabilities ?? []).includes(c));
  if (missing.length) {
    return { ...base, outcome: 'NOT_RUN', reason: `missing capability: ${missing.join(', ')}` };
  }
  let result;
  try {
    result = await engine.run(task);
  } catch (err) {
    return { ...base, outcome: 'FAIL', error: String(err?.message ?? err) };
  }
  const oracle = oracleJudge(task, result?.value);
  return { ...base, outcome: oracle.pass ? 'PASS' : 'FAIL', oracle: { expected: oracle.expected, actual: oracle.actual } };
}

export async function runBenchmark({ engines, tasks, concurrencies = CONCURRENCIES }) {
  const records = [];
  const denominator = tasks.length;
  for (const engine of engines) {
    for (const concurrency of concurrencies) {
      const rows = await pool(tasks, concurrency, (t) => runTask(engine, t, concurrency, denominator));
      records.push(...rows);
      const count = (o) => rows.filter((r) => r.outcome === o).length;
      records.push({
        type: 'summary', engine: engine.name, concurrency, planned: denominator,
        passed: count('PASS'), failed: count('FAIL'), notRun: count('NOT_RUN'),
      });
    }
  }
  return { records };
}

export const toJsonl = (records) => records.map((r) => JSON.stringify(r)).join('\n') + '\n';

const ALL_CAPS = ['navigation', 'semantic-read', 'js', 'wait', 'action', 'fill', 'invoke', 'screenshot'];

// Deterministic local stand-in engine: reports each scenario's expectation.
export function fixtureEngine(name) {
  return { name, capabilities: ALL_CAPS, run: async (task) => ({ value: task.expected }) };
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) throw new Error(`unexpected argument: ${argv[i]}`);
    if (argv[i + 1] === undefined) throw new Error(`missing value for ${argv[i]}`);
    o[argv[i].slice(2)] = argv[++i];
  }
  return o;
}

export async function main(argv) {
  const a = parseArgs(argv);
  const here = path.dirname(fileURLToPath(import.meta.url));
  const parsed = JSON.parse(readFileSync(a.tasks ?? path.join(here, 'scenarios.json'), 'utf8'));
  const tasks = Array.isArray(parsed) ? parsed : parsed.scenarios;
  const engines = (a.engines ?? 'fixture-a,fixture-b').split(',').filter(Boolean).map(fixtureEngine);
  const concurrencies = a.concurrency ? a.concurrency.split(',').map(Number) : CONCURRENCIES;
  if (concurrencies.some((n) => !Number.isInteger(n) || n < 1)) throw new Error('invalid --concurrency');
  const { records } = await runBenchmark({ engines, tasks, concurrencies });
  const text = toJsonl(records);
  if (a.out) writeFileSync(a.out, text); else process.stdout.write(text);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
}
