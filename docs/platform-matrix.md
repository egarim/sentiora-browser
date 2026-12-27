# Platform test matrix (local, no hosted CI)

The platform matrix is recorded locally. This change adds **no hosted CI
workflow** (no `.github/workflows`, no other hosted CI configuration); every
run happens on a developer or reviewer machine.

## Entrypoint

```sh
npm test            # same as: node test/platform-matrix.mjs --run
npm run test:matrix # alias
```

`--run` discovers every `*.test.mjs` / `*.test.js` / `*.test.cjs` file under
`test/` and `research/`, runs each with `node --test <file>` in its own
process, prints a summary table, and writes the records as a JSON array to
`$SENTIORA_MATRIX_REPORT` (default: `<os tmpdir>/sentiora-platform-matrix.json`).
It exits non-zero only if some record is `FAIL`.

Other modes:

- `node test/platform-matrix.mjs --platform` prints `{"os", "arch", "browser"}`.
- `node test/platform-matrix.mjs --list` prints the discovered test paths.

## Record fields

| field     | meaning |
|-----------|---------|
| `os`      | `process.platform` (e.g. `linux`, `darwin`, `win32`) |
| `arch`    | `process.arch` (e.g. `x64`, `arm64`) |
| `browser` | value of `SENTIORA_BROWSER`, or `not-installed` when unset |
| `test`    | repository-relative test path, e.g. `test/platform-matrix.test.mjs` |
| `status`  | one of the four values below |

A record may also carry a `reason` string for `BLOCKED` results.

## Status values

- `PASS` – the test file ran and exited 0.
- `FAIL` – the test file ran and exited non-zero.
- `BLOCKED` – the run could not happen or was unavailable: the process could
  not be spawned, the runner threw, or the file failed only because a
  dependency declared in `package.json` is not installed (for example
  `playwright` before `npm ci`). Install dependencies to turn these into
  real `PASS`/`FAIL` results.
- `NOT_RUN` – the test was discovered but not executed.

Collect a matrix by running `npm test` on each OS/arch you care about and
keeping the JSON reports; set `SENTIORA_BROWSER` to label the browser state.
