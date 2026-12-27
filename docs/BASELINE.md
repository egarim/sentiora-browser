# Baseline measurements

`test/baseline.mjs` runs every scenario in `research/multi-engine/scenarios.json`
(read only, never modified) and writes one raw JSONL record per scenario. The
records are raw data: no averaging across runs and no comparison is done here.

```
node test/baseline.mjs --provider none|chromium --output <file.jsonl> [--runner <module>] [--samples <n>]
```

- `--provider none` measures nothing; every record is `not_run`.
- `--provider chromium` uses the built-in playwright-core runner, but only if a
  Chromium binary is already installed. The harness never downloads or installs
  a browser.
- `--runner <module>` uses another runner. The module exports a default (or
  `run`) function `(scenario, { baseUrl, samples, runId }) => ({ samples })`,
  where `samples` are measured durations in ms. It can also export `versions`.
  Scenarios run against the local fixture server
  (`research/multi-engine/fixture.mjs`, loopback only, synthetic data).
- `--samples` sets how many samples per scenario the built-in runner takes (default 5).

The process exits 0 when records were written, including when some are
`failed` or `not_run`. It exits 2 only when the arguments are invalid.

## Statuses

| status | meaning |
|---|---|
| `ok` | a runner returned at least one observed sample |
| `not_run` | nothing was observed: provider `none`, no Chromium binary or runner, or the runner returned no samples |
| `failed` | the runner threw an error; the error message is in `error` |

Chromium is recorded as `not_run` unless an actual run is observed. A missing
browser, a missing runner or an empty sample list never counts as `ok`.

Failed records are kept in the output and do not stop the run. The harness
moves on to the next scenario, so the output always has one record per scenario.

## JSONL fields

| field | type | meaning |
|---|---|---|
| `fixture` | string | scenario `id` from `scenarios.json` |
| `path` | string | scenario `path` on the fixture server |
| `status` | string | `ok`, `failed` or `not_run` |
| `p50_ms` | number \| null | nearest-rank 50th percentile of sorted sample durations |
| `p95_ms` | number \| null | nearest-rank 95th percentile of sorted sample durations |
| `samples` | number | number of observed samples (0 when not `ok`) |
| `memory_rss_kb` | number \| null | harness process RSS in KiB after the scenario, unless the runner reports its own value |
| `cpu_ms` | number \| null | harness process user+system CPU time in ms during the scenario, unless the runner reports its own value |
| `versions` | object | `schema`, `node`, `provider`, `playwright_core` (installed version or null), `browser` (e.g. `chromium 1xx…` or null), plus anything the runner exports |
| `hardware` | object | `os`, `arch`, `os_release`, `cpu_model`, `cpu_count`, `total_memory_kb` |
| `recorded_at` | string | ISO-8601 time the record was made |
| `reason` | string | only on `not_run`: why nothing was observed |
| `error` | string | only on `failed`: the runner error message |

Percentiles use nearest rank: rank = ceil(p × n) on the sorted samples. For
`[10, 20, 30, 40, 50]` this gives p50 = 30 and p95 = 50. A single sample gives
that sample for both.

`memory_rss_kb` and `cpu_ms` cover the harness process only. They do not
include the separate browser processes. Read them as a coarse baseline, not as
the browser's own resource use.

## Running with Chromium locally

1. `npm ci` installs the pinned `playwright` and `playwright-core` (devDependency).
2. Install the browser once: `npx playwright-core install chromium`. This
   download is setup, not a measurement. Do it before the run, and do not time
   or record it.
3. Run the harness:
   `node test/baseline.mjs --provider chromium --output baseline-chromium.jsonl`
4. Check that the records have `status: "ok"` and that `versions.browser` names
   the Chromium build. If every record is still `not_run`, the binary was not found.

Use only the local fixture and synthetic data. No credentials, cookies or
external sites.

## Tests

`node --test test/baseline.test.mjs` exercises the harness with provider
`none`, with provider `chromium` and no browser binary (`PLAYWRIGHT_BROWSERS_PATH`
points to an empty directory), and with stub runners. The tests never install,
download or launch Chromium and never use the network.
