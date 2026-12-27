#!/usr/bin/env node
/**
 * Local platform-matrix recorder. No hosted CI: run it with `npm test`.
 *
 *   node test/platform-matrix.mjs --platform  print {os, arch, browser}
 *   node test/platform-matrix.mjs --list      print discovered test files
 *   node test/platform-matrix.mjs --run       run each test file, write records
 *
 * Each record is {os, arch, browser, test, status} with status one of
 * PASS, FAIL, BLOCKED, NOT_RUN. `--run` exits non-zero only on FAIL.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const STATUSES = Object.freeze(['PASS', 'FAIL', 'BLOCKED', 'NOT_RUN']);

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const TEST_DIRS = ['test', 'research'];
const TEST_FILE = /\.test\.(mjs|cjs|js)$/;

/** @param {NodeJS.ProcessEnv} [env] */
export function platformInfo(env = process.env) {
  return {
    os: process.platform,
    arch: process.arch,
    browser: env.SENTIORA_BROWSER ? env.SENTIORA_BROWSER : 'not-installed',
  };
}

/** Repository-relative, '/'-separated, sorted test file paths. */
export function discoverTests(root = ROOT) {
  const found = [];
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (e.isDirectory()) {
        if (e.name !== 'node_modules' && !e.name.startsWith('.')) walk(join(dir, e.name));
      } else if (e.isFile() && TEST_FILE.test(e.name)) {
        found.push(relative(root, join(dir, e.name)).split(sep).join('/'));
      }
    }
  };
  for (const d of TEST_DIRS) walk(join(root, d));
  return found.sort();
}

/**
 * @param {{ran?: boolean, blocked?: boolean, code?: number|null}|undefined} outcome
 * @returns {'PASS'|'FAIL'|'BLOCKED'|'NOT_RUN'}
 */
export function classifyOutcome(outcome) {
  if (!outcome || outcome.ran === false) return 'NOT_RUN';
  if (outcome.blocked) return 'BLOCKED';
  return outcome.code === 0 ? 'PASS' : 'FAIL';
}

export function buildMatrixRecord(platform, test, outcome) {
  const record = {
    os: platform.os,
    arch: platform.arch,
    browser: platform.browser,
    test,
    status: classifyOutcome(outcome),
  };
  if (outcome && outcome.reason) record.reason = outcome.reason;
  return record;
}

/** Declared dependencies that are not installed under the repository root. */
function missingDependencies(root) {
  let pkg;
  try {
    pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  } catch {
    return new Set();
  }
  const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });
  return new Set(names.filter((n) => {
    try {
      readFileSync(join(root, 'node_modules', n, 'package.json'));
      return false;
    } catch {
      return true;
    }
  }));
}

/** Default runner: `node --test <file>` in a child process. */
export function createNodeRunner({ root = ROOT, env = process.env } = {}) {
  const missing = missingDependencies(root);
  return (test) => {
    const r = spawnSync(process.execPath, ['--test', test], { cwd: root, env, encoding: 'utf8' });
    if (r.stdout) process.stdout.write(r.stdout);
    if (r.stderr) process.stderr.write(r.stderr);
    if (r.error) return { ran: true, blocked: true, code: null, reason: `spawn failed: ${r.error.message}` };
    if (r.status !== 0) {
      // Only a declared-but-uninstalled dependency counts as BLOCKED; any other failure is FAIL.
      const m = `${r.stdout}\n${r.stderr}`.match(/Cannot find package '([^']+)'/);
      if (m && missing.has(m[1])) {
        return { ran: true, blocked: true, code: r.status, reason: `dependency not installed: ${m[1]}` };
      }
    }
    return { ran: true, code: r.status };
  };
}

export function defaultReportPath(env = process.env) {
  return env.SENTIORA_MATRIX_REPORT || join(tmpdir(), 'sentiora-platform-matrix.json');
}

/**
 * Run every discovered test with `runner` and write the records as JSON.
 * A runner that throws yields BLOCKED for that test; tests past `limit` are NOT_RUN.
 */
export async function runMatrix({
  root = ROOT,
  env = process.env,
  tests = discoverTests(root),
  runner = createNodeRunner({ root, env }),
  reportPath = defaultReportPath(env),
  limit = Infinity,
} = {}) {
  const platform = platformInfo(env);
  const records = [];
  for (const [i, test] of tests.entries()) {
    let outcome;
    if (i >= limit) {
      outcome = { ran: false };
    } else {
      try {
        outcome = await runner(test);
      } catch (err) {
        outcome = { ran: true, blocked: true, reason: `runner error: ${err && err.message}` };
      }
    }
    records.push(buildMatrixRecord(platform, test, outcome));
  }
  writeFileSync(reportPath, `${JSON.stringify(records, null, 2)}\n`);
  return records;
}

async function main(argv) {
  if (argv.includes('--platform')) {
    process.stdout.write(`${JSON.stringify(platformInfo())}\n`);
    return 0;
  }
  if (argv.includes('--list')) {
    process.stdout.write(`${JSON.stringify(discoverTests())}\n`);
    return 0;
  }
  if (argv.includes('--run')) {
    const reportPath = defaultReportPath();
    const records = await runMatrix({ reportPath });
    process.stdout.write('\nplatform matrix\n');
    for (const r of records) {
      process.stdout.write(`${r.status.padEnd(8)}${r.test}${r.reason ? `  (${r.reason})` : ''}\n`);
    }
    const p = platformInfo();
    process.stdout.write(`os=${p.os} arch=${p.arch} browser=${p.browser} report=${reportPath}\n`);
    return records.some((r) => r.status === 'FAIL') ? 1 : 0;
  }
  process.stderr.write('usage: node test/platform-matrix.mjs --platform | --list | --run\n');
  return 2;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = await main(process.argv.slice(2));
}
