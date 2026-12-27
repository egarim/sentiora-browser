# Engine registry

`src/engines/registry.mjs` exposes `createEngineRegistry({ providers })`, `ENGINE_NAMES`, `DEFAULT_ENGINE` and `stampReceipt`.

## Engines
- `chromium` — the default.
- `blood` — optional, capability-negotiated.
- `lightpanda` — optional, capability-negotiated, off by default; see `LIGHTPANDA.md`.
- `auto` — resolves to `chromium`.

`select(name = 'chromium', { capabilities })` probes the provider, checks the version and capabilities, then calls `start()`. It never installs or downloads a binary.

## Error codes (`EngineError.code`)
- `UNKNOWN_ENGINE` — name not in the list.
- `UNKNOWN_CAPABILITY` — capability not in `KNOWN_CAPABILITIES`; `start()` is not called.
- `UNSUPPORTED_CAPABILITY` — known, but the engine does not declare it.
- `ENGINE_UNAVAILABLE` — no provider, or the probe failed (e.g. ENOENT).
- `ENGINE_VERSION_MISMATCH` — probed version differs from `expectedVersion`.
- `ENGINE_START_FAILED` — `start()` rejected.

## Receipts
`stampReceipt(receipt, selection)` records the actual engine that ran, not the requested name.
