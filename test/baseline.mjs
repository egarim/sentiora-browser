#!/usr/bin/env node
/**
 * Baseline measurement harness. Schema and procedure: docs/BASELINE.md.
 *
 *   node test/baseline.mjs --provider none|chromium --output <file.jsonl>
 *                          [--runner <module>] [--samples <n>]
 *
 * Emits one JSONL record per scenario of research/multi-engine/scenarios.json
 * (read only). A record is "ok" only when a runner returned observed samples;
 * otherwise it is "not_run". A runner error yields a "failed" record and the
 * run continues. The process exits 0 unless the arguments are invalid.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const SCHEMA_VERSION = 1;
export const PROVIDERS = Object.freeze(['none', 'chromium']);
export const STATUSES = Object.freeze(['ok', 'failed', 'not_run']);
export const SCENARIOS_PATH = fileURLToPath(new URL('../research/multi-engine/scenarios.json', import.meta.url));

const require = createRequire(import.meta.url);

/** Nearest-rank percentile on sorted samples. */
function nearestRank(sorted, p) {
  const rank = Math.max(1, Math.ceil(p * sorted.length));
  return sorted[rank - 1];
}

/** @param {number[]} durations milliseconds */
export function summarize(durations) {
  if (!Array.isArray(durations) || durations.length === 0) throw new Error('no samples');
  if (!durations.every((d) => typeof d === 'number' && Number.isFinite(d) && d >= 0)) {
    throw new Error('samples must be finite non-negative numbers');
  }
  const sorted = [...durations].sort((a, b) => a - b);
  return { p50_ms: nearestRank(sorted, 0.5), p95_ms: nearestRank(sorted, 0.95) };
}

export function loadScenarios(path = SCENARIOS_PATH) {
  return JSON.parse(readFileSync(path, 'utf8')).scenarios;
}

export function hardwareInfo() {
  const cpus = os.cpus();
  return {
    os: process.platform,
    arch: process.arch,
    os_release: os.release(),
    cpu_model: cpus[0] ? cpus[0].model : null,
    cpu_count: cpus.length,
    total_memory_kb: Math.round(os.totalmem() / 1024),
  };
}

function packageVersion(name) {
  try {
    return require(`${name}/package.json`).version;
  } catch {
    return null;
  }
}

export function baseVersions(provider) {
  return {
    schema: SCHEMA_VERSION,
    node: process.versions.node,
    provider,
    playwright_core: packageVersion('playwright-core'),
    browser: null,
  };
}

/**
 * Built-in Chromium runner via playwright-core. Returns null when the browser
 * binary is not installed, so nothing is downloaded or launched implicitly.
 */
export async function chromiumRunner() {
  let chromium;
  try {
    ({ chromium } = await import('playwright-core'));
  } catch {
    return null;
  }
  let executable;
  try {
    executable = chromium.executablePath();
  } catch {
    return null;
  }
  if (!executable || !existsSync(executable)) return null;
  let browser = null;
  const runner = {
    versions: {},
    async setup() {
      browser = await chromium.launch({ headless: true });
      runner.versions.browser = `chromium ${browser.version()}`;
    },
    async run(scenario, { baseUrl, samples, runId }) {
      const durations = [];
      for (let i = 0; i < samples; i++) {
        const ctx = await browser.newContext();
        try {
          const page = await ctx.newPage();
          const url = baseUrl + scenario.path.replace('RUN_ID', `${runId}-${i}`);
          const start = performance.now();
          await page.goto(url, { waitUntil: 'load' });
          const text = scenario.expected && scenario.expected.text;
          if (text) await page.getByText(text).waitFor({ timeout: 5000 });
          durations.push(performance.now() - start);
        } finally {
          await ctx.close();
        }
      }
      return { samples: durations };
    },
    async teardown() {
      if (browser) await browser.close();
    },
  };
  return runner;
}

/** Normalize a runner module: default function, `run` export, or runner object. */
function asRunner(mod) {
  const candidate = mod && mod.default !== undefined ? mod.default : mod;
  if (typeof candidate === 'function') return { run: candidate, versions: mod.versions };
  if (candidate && typeof candidate.run === 'function') return candidate;
  if (mod && typeof mod.run === 'function') return mod;
  throw new Error('runner module must export a run function');
}

export async function loadRunner(spec) {
  return asRunner(await import(pathToFileURL(resolve(spec)).href));
}

function emptyRecord(scenario, status, versions, hardware) {
  return {
    fixture: scenario.id,
    path: scenario.path,
    status,
    p50_ms: null,
    p95_ms: null,
    samples: 0,
    memory_rss_kb: null,
    cpu_ms: null,
    versions,
    hardware,
    recorded_at: new Date().toISOString(),
  };
}

/** Measure one scenario. Never throws: errors become "failed" records. */
export async function measureScenario(scenario, { runner, ctx, versions, hardware, notRunReason }) {
  if (!runner) return { ...emptyRecord(scenario, 'not_run', versions, hardware), reason: notRunReason };
  const cpu0 = process.cpuUsage();
  try {
    const result = await runner.run(scenario, ctx);
    const cpu = process.cpuUsage(cpu0);
    if (!result || !Array.isArray(result.samples) || result.samples.length === 0) {
      return { ...emptyRecord(scenario, 'not_run', versions, hardware), reason: 'runner observed no samples' };
    }
    const { p50_ms, p95_ms } = summarize(result.samples);
    return {
      ...emptyRecord(scenario, 'ok', versions, hardware),
      p50_ms,
      p95_ms,
      samples: result.samples.length,
      memory_rss_kb: Number.isFinite(result.memory_rss_kb)
        ? result.memory_rss_kb
        : Math.round(process.memoryUsage().rss / 1024),
      cpu_ms: Number.isFinite(result.cpu_ms) ? result.cpu_ms : (cpu.user + cpu.system) / 1000,
    };
  } catch (err) {
    return {
      ...emptyRecord(scenario, 'failed', versions, hardware),
      error: String(err && err.message ? err.message : err),
    };
  }
}

/**
 * Run every scenario and write JSONL to `output`. `runner` overrides the
 * provider default; pass null to force "not_run".
 */
export async function runBaseline({
  provider = 'none',
  output,
  runner,
  samples = 5,
  scenarios = loadScenarios(),
} = {}) {
  if (!PROVIDERS.includes(provider)) throw new Error(`unknown provider: ${provider}`);
  if (!Number.isInteger(samples) || samples < 1) throw new Error('samples must be a positive integer');
  let active = runner;
  if (active === undefined) active = provider === 'chromium' ? await chromiumRunner() : null;
  const notRunReason = provider === 'none'
    ? 'provider none'
    : 'no Chromium run observed: runner unavailable';
  const hardware = hardwareInfo();
  const records = [];
  let fixture = null;
  let setupError = null;
  try {
    if (active) {
      const { startFixture } = await import('../research/multi-engine/fixture.mjs');
      fixture = await startFixture();
      try {
        if (typeof active.setup === 'function') await active.setup();
      } catch (err) {
        setupError = String(err && err.message ? err.message : err);
      }
    }
    const versions = { ...baseVersions(provider), ...(active && active.versions) };
    for (const scenario of scenarios) {
      let record;
      if (setupError) {
        record = { ...emptyRecord(scenario, 'failed', versions, hardware), error: `runner setup: ${setupError}` };
      } else {
        const ctx = { baseUrl: fixture && fixture.baseUrl, samples, runId: `baseline-${scenario.id}` };
        record = await measureScenario(scenario, { runner: active, ctx, versions, hardware, notRunReason });
      }
      records.push(record);
    }
  } finally {
    if (active && typeof active.teardown === 'function') {
      try { await active.teardown(); } catch { /* teardown errors do not discard records */ }
    }
    if (fixture) await fixture.close();
  }
  if (output) writeFileSync(output, records.map((r) => JSON.stringify(r)).join('\n') + '\n');
  return records;
}

export function parseArgs(argv) {
  const opts = { provider: 'none', output: null, runner: null, samples: 5 };
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    const value = argv[i + 1];
    if (key === '--provider') opts.provider = value;
    else if (key === '--output') opts.output = value;
    else if (key === '--runner') opts.runner = value;
    else if (key === '--samples') opts.samples = Number(value);
    else throw new Error(`unknown argument: ${key}`);
    if (value === undefined) throw new Error(`missing value for ${key}`);
    i++;
  }
  if (!opts.output) throw new Error('--output is required');
  return opts;
}

async function main() {
  let opts;
  try {
    opts = parseArgs(process.argv.slice(2));
    if (!PROVIDERS.includes(opts.provider)) throw new Error(`unknown provider: ${opts.provider}`);
  } catch (err) {
    process.stderr.write(`baseline: ${err.message}\n`);
    process.exit(2);
  }
  const runner = opts.runner ? await loadRunner(opts.runner) : undefined;
  const records = await runBaseline({ ...opts, runner });
  const counts = Object.fromEntries(STATUSES.map((s) => [s, records.filter((r) => r.status === s).length]));
  process.stderr.write(`baseline: ${records.length} records -> ${opts.output} ${JSON.stringify(counts)}\n`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
