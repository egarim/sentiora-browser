# Engine selection and safe fallback

- Chromium is the default engine: `selectEngine({})` returns `{ engineId: 'chromium', autoSelect: false }`.
- Automatic selection is off by default. An unknown or disabled engine throws `EngineError` `ENGINE_UNAVAILABLE`; it never silently becomes Chromium.
- Only verified capabilities are honoured. A required capability that is missing or `verified: false` throws `CAPABILITY_DENIED`.
- Fallback (`src/engines/fallback.mjs`) is limited to pre-dispatch failures or safe reads. `canFallback` is true for any read, and for a write only in the `pre-dispatch` phase.
- An uncertain write (`post-dispatch` or `unknown` phase) is never replayed: `runWithFallback` rethrows the primary error unchanged and does not call the fallback.
