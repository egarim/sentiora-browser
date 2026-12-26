// @ts-check
/**
 * JSON-RPC 2.0 contracts for the sentiora-browser stdio transport.
 */

export const JSONRPC_VERSION = '2.0';

/** Typed error codes. */
export const ErrorCodes = Object.freeze({
  PARSE_ERROR: -32700,
  INVALID_REQUEST: -32600,
  METHOD_NOT_FOUND: -32601,
  INVALID_PARAMS: -32602,
  INTERNAL_ERROR: -32603,
  MESSAGE_TOO_LARGE: -32001,
  DEADLINE_EXCEEDED: -32002,
  REQUEST_CANCELLED: -32003,
});

export const CANCEL_METHOD = '$/cancelRequest';

/** @typedef {string | number} RpcId */
/** @typedef {{code: number, message: string, data?: unknown}} RpcError */
/** @typedef {{jsonrpc: '2.0', id: RpcId, method: string, params?: any}} RpcRequest */
/** @typedef {{jsonrpc: '2.0', method: string, params?: any}} RpcNotification */
/** @typedef {{jsonrpc: '2.0', id: RpcId | null, result: unknown}} RpcSuccess */
/** @typedef {{jsonrpc: '2.0', id: RpcId | null, error: RpcError}} RpcFailure */
/** @typedef {{signal: AbortSignal, id: RpcId}} HandlerContext */
/** @typedef {(params: any, ctx: HandlerContext) => unknown | Promise<unknown>} Handler */

/** Error a handler may throw to return a typed error. */
export class RpcException extends Error {
  /**
   * @param {number} code
   * @param {string} message
   * @param {unknown} [data]
   */
  constructor(code, message, data) {
    super(message);
    this.code = code;
    this.data = data;
  }
}

/**
 * @param {RpcId | null} id
 * @param {unknown} result
 * @returns {RpcSuccess}
 */
export function success(id, result) {
  return { jsonrpc: JSONRPC_VERSION, id, result };
}

/**
 * @param {RpcId | null} id
 * @param {number} code
 * @param {string} message
 * @param {unknown} [data]
 * @returns {RpcFailure}
 */
export function failure(id, code, message, data) {
  /** @type {RpcError} */
  const error = { code, message };
  if (data !== undefined) error.data = data;
  return { jsonrpc: JSONRPC_VERSION, id, error };
}

/** @param {unknown} id */
export function isValidId(id) {
  return typeof id === 'string' || (typeof id === 'number' && Number.isFinite(id));
}
