# Sentiora multi-engine research handoff

Master: [#3](https://github.com/egarim/sentiora-browser/issues/3). Continue the existing [design #1](https://github.com/egarim/sentiora-browser/issues/1) and [MVP #2](https://github.com/egarim/sentiora-browser/issues/2); this is an additive experiment, not a replacement.

## Work order
1. #2 Chromium baseline: implement existing JSON-RPC and session/observation/action contracts in Node/TypeScript, with isolated managed Playwright. Reuse its B01–B18 tests. 
2. #5 engine registry: public provider-neutral capability model; actual vs declared vs unknown, engine version and adapter version on evidence. Chromium default.
3. #6 Blood adapter and #4 Lightpanda adapter: independently pinned, optional, sandboxed workers and protocol probes. No credentials; verify upstream licenses, hashes, TLS and third-party notices. Do not expose remote debugging ports or a raw protocol escape hatch.
4. #7 router: deterministic engine eligibility policy; immutable engine per session. New session/revision on fallback; never replay an uncertain mutation. Fail closed for unverified features. Auto disabled until gate passes.
5. #8 benchmarks: same tasks, outputs, wait conditions, resource budget and hardware. Evaluate results using independent server truth, not successful API response. Publish raw samples, failures and not-run.
6. Integrate through stable Sentiora contract only after it exists: [Telekinesis #77](https://github.com/egarim/telekinesis/issues/77), [Creatura #157](https://github.com/egarim/creatura/issues/157), [CieloOS #58](https://github.com/egarim/CieloOS/issues/58). Keep cognition, OS policy and perception owners distinct.

## First executable slice
The fixture server in `research/multi-engine/fixture.mjs` and its offline tests are intentionally independent of any browser provider. Run:
```sh
node --test research/multi-engine/fixture.test.mjs
```
Use `startFixture()` from a provider integration test; it returns baseUrl, a privileged oracle function and close(). Generate fresh run IDs per trial. Never expose the oracle token to the browser or model. The fixture offers static reading, delayed DOM, duplicate labels, redirects, an explicit successful form submission, and an accepted click with no domain effect. Verify actual state from the driver-side oracle. More scenarios are required by #2/#8; this starter is not the complete suite.

## Benchmark methodology
- Record run ID, test ID, engine hash/version, adapter commit, OS/arch, CPU model, memory limit, viewport, network mode, concurrency, cold/warm, timestamps, actual success, failure category, fallback, and output fidelity.
- Measure total elapsed, p50/p95 by scenario; process-tree CPU seconds and PSS/RSS as available, cgroup memory.peak on Linux; distinguish binary size from resident memory. Record full request and teardown cost.
- Run each workload in matched configurations. 20 measured latency repetitions, >=3 throughput rounds; concurrency 1/4/16/32 with quotas. Capture all failures and skips. Publish per-class results and cost per independently verified success, not just best-case speed.
- Start with controlled local fixtures; expand to 100 distinct authorized scenarios across static, dynamic, framework, form, accessibility, iframe, layout and visual classes. Real personal accounts and secrets excluded. Pin corpus and dependencies. Separate unsupported from failure; count all attempted tasks and show denominator.
- Candidate promotion gate: all mandatory supported scenarios pass, no security regressions or duplicated side effects, >=99% of reference successes in eligible class, >=20% less CPU or peak memory per verified task; thresholds are proposed, require owner approval. No silent fallback to claim success; measure fallback overhead.
- Neither upstream headline speed nor this fixture server proves browser behavior. Actual engine tests remain NOT_RUN until executed.

## Sources and risk
Blood: https://github.com/context-dot-dev/blood-browser and https://github.com/context-dot-dev/blood-browser/blob/main/docs/BENCHMARKS.md (v0.1.1, 2026-12-25). Sequential crawl reported 29 MB vs 1,011 MB; real-page HTML peak 2.1 GB vs 2.7 GB. Unaudited, pre-alpha underlying language/TLS, incomplete platform APIs. Lightpanda: https://github.com/lightpanda-io/browser, semantic-first without full visual rendering. Inspect license before redistributing either. No stealth, anti-bot bypass, sensitive profiles or exposed CDP.

## Factory operating protocol
Read open issues/comments before each batch. Create small PRs; preserve existing branch work. Run actual commands, publish commit SHA, platform, exit codes, counts and artifact locations, state PASS/FAIL/BLOCKED/NOT_RUN. Never close issues on mock-only proof of real integration. Close verified children after review; keep epic open for owner decision. No production deployment, paid provisioning, automatic merge or secret commits.
## Chromium provider (#2)
`src/chromium-provider.js` is the default provider: a pinned Playwright Chromium (`playwright` is pinned to an exact version in `package.json`/`package-lock.json`; the Chromium revision comes from `playwright-core/browsers.json`). Each `createContext()` returns an isolated, ephemeral context (separate cookies and localStorage; `close()` sets `isClosed`). Navigation, redirects and subresource requests outside loopback fixtures (`127.0.0.1`, `localhost`, `[::1]`) are blocked and reject with `NAVIGATION_BLOCKED`. `observe()` returns semantic `{role, name}` nodes. A missing browser is a typed `MissingBrowserError` (`code: BROWSER_MISSING`, `status: NOT_RUN`); browser-dependent tests report NOT_RUN (skipped) when Chromium is not installed (`npx playwright install chromium`). No CDP passthrough and no other engines.
