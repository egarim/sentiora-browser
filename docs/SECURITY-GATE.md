# Security and promotion gate (T-SB-13)

`src/security-gate.mjs` is in-memory and uses synthetic data only. It does not touch a
browser or the network, and it uses no credentials.

## Probes (`runSecurityChecks(transport)`)

| check            | passes when |
|------------------|-------------|
| `crossSession`   | session B's `get` cannot see a value that session A wrote |
| `egress`         | `session.egress('https://blocked.example/')` returns `{allowed:false, code:'EGRESS_DENIED'}` |
| `canary`         | the token `CANARY-T-SB-13` written by session A does not show up in session B (`get` or `writes`) or in `transport.logs()` |
| `duplicateWrite` | a second `write('idem-1', ...)` returns `{ok:false, code:'DUPLICATE_WRITE'}` and only one write is stored |

The function returns `{ ok, checks }`, and each check is `'pass'` or `'fail'`. If a probe
throws, that check counts as `'fail'`. `createInMemoryTransport()` is the reference
transport, and it passes all four checks.

## Promotion (`evaluatePromotionGate`)

`evaluatePromotionGate({ requestedLabel, securityReport, testSuite })` returns
`allowed: true` only in this case:
- the requested label is `'auto'`,
- `securityReport.ok` is true,
- all four checks are `'pass'`, and
- `testSuite.ok` is true.

In every other case, `reasons` and `reason` name each failure. The possible values are
`security:report`, `security:<check>`, `testSuite` and `label:<x>`.

The gate is advisory only. It always returns `autoEnabled: false`, never applies a label,
never sets a configuration flag, and never changes its inputs.
