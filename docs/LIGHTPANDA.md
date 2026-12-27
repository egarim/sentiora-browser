# Lightpanda provider (optional)

`src/engine/lightpanda.mjs` is an optional, experimental provider. It is **off by default**: only `createLightpandaProvider({ enabled: true })` turns it on. Environment variables such as `LIGHTPANDA_ENABLED` are ignored. Chromium stays the default engine.

## Descriptor
`LIGHTPANDA_DESCRIPTOR` pins `id: 'lightpanda'`, a fixed `version`, a `sha256` and `license: 'AGPL-3.0'`. The sha256 is a placeholder (all zeros) until a person records the digest of a reviewed release artifact. Until then every real binary fails verification.

## API
- `verifyLightpandaArtifact({ bytes, descriptor })` returns `{ok:true}`, `{ok:false,error:{code:'HASH_MISMATCH'}}` or `{ok:false,error:{code:'LICENSE_NOT_ALLOWED'}}`.
- `probeLightpanda({ binaryPath })` hashes a local file and never runs it. A missing file returns `{status:'NOT_RUN', reason:'BINARY_MISSING'}`. A remote URL returns `{status:'ERROR', reason:'LOCAL_BINARY_REQUIRED'}`.
- `validateLightpandaRequest(req)` rejects `credentials`, `cookies`, `secrets`, `screenshot` and URLs with user info as `FORBIDDEN_INPUT` with the field name, before anything starts.
- `provider.supports(cap)` / `provider.invoke(cap, req)`: capabilities are `navigate`, `snapshot`, `click`, `type`. Anything else, including `screenshot` and CDP passthrough, returns `UNSUPPORTED_CAPABILITY`. Supported calls return `NOT_IMPLEMENTED`, never an empty success.
- `provider.createSession()` creates an isolated `profileDir` under `workDir`. `close()` removes it.
- `registerLightpanda(providers, provider)` adds a registry entry only for an enabled provider. The registry then reports a missing or unverified binary as `ENGINE_UNAVAILABLE`.

Nothing in this module downloads, installs or executes a Lightpanda binary.
