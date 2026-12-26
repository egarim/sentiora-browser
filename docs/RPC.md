# JSON-RPC over stdio

Newline-delimited JSON-RPC 2.0: one JSON message per line (`\n`), UTF-8. Strings are JSON-encoded, so values can never inject a second message. Code: `src/contracts.js`, `src/server.js`.

## Request
```json
{"jsonrpc":"2.0","id":"a-1","method":"echo","params":{"text":"hi"}}
```

## Success response (id echoed with its original type)
```json
{"jsonrpc":"2.0","id":"a-1","result":{"text":"hi"}}
```

## Parse error (-32700, id null)
```json
{"jsonrpc":"2.0","id":null,"error":{"code":-32700,"message":"Parse error"}}
```

## Message too large (-32001)
Lines longer than `maxMessageBytes` (default 1048576) are discarded without calling a handler; the stream continues with the next line.
```json
{"jsonrpc":"2.0","id":null,"error":{"code":-32001,"message":"Message exceeds 256 bytes"}}
```

## Deadlines: `params.deadlineMs`
A request may set `params.deadlineMs` (positive number, milliseconds). Otherwise the server default (`defaultDeadlineMs`, 30000) applies. On expiry the handler's `AbortSignal` is aborted and the response is error `-32002` (DEADLINE_EXCEEDED).

## Cancellation: `$/cancelRequest`
A notification (no `id`, no response):
```json
{"jsonrpc":"2.0","method":"$/cancelRequest","params":{"id":5}}
```
The in-flight request 5 has its signal aborted and receives exactly one response, error `-32003` (REQUEST_CANCELLED).

## Error codes
| Code | Name |
|---|---|
| -32700 | PARSE_ERROR |
| -32600 | INVALID_REQUEST (also wrong `jsonrpc` version) |
| -32601 | METHOD_NOT_FOUND |
| -32602 | INVALID_PARAMS |
| -32603 | INTERNAL_ERROR |
| -32001 | MESSAGE_TOO_LARGE |
| -32002 | DEADLINE_EXCEEDED |
| -32003 | REQUEST_CANCELLED |
