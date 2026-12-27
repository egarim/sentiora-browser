// Engine registry: chromium (default), blood, lightpanda, auto.
// Providers are injected; this module never downloads or installs binaries.

export const ENGINE_NAMES = Object.freeze(['chromium', 'blood', 'lightpanda', 'auto']);
export const DEFAULT_ENGINE = 'chromium';
export const KNOWN_CAPABILITIES = Object.freeze(['navigate', 'snapshot', 'click', 'type', 'screenshot', 'evaluate']);

export class EngineError extends Error {
  constructor(code, message, data) {
    super(message);
    this.name = 'EngineError';
    this.code = code;
    if (data !== undefined) this.data = data;
  }
}

/**
 * Provider shape: { probe(): Promise<{version, capabilities?, engine?}>,
 *   start(): Promise<{engine?, ...}>, expectedVersion?, capabilities? }
 */
export function createEngineRegistry({ providers = {} } = {}) {
  const concrete = ENGINE_NAMES.filter((n) => n !== 'auto');

  async function select(name = DEFAULT_ENGINE, { capabilities = [] } = {}) {
    if (!ENGINE_NAMES.includes(name)) {
      throw new EngineError('UNKNOWN_ENGINE', `unknown engine: ${String(name)}`);
    }
    for (const cap of capabilities) {
      if (!KNOWN_CAPABILITIES.includes(cap)) {
        throw new EngineError('UNKNOWN_CAPABILITY', `unknown capability: ${String(cap)}`);
      }
    }
    const resolved = name === 'auto' ? DEFAULT_ENGINE : name;
    const provider = providers[resolved];
    if (!provider) {
      throw new EngineError('ENGINE_UNAVAILABLE', `engine not available: ${resolved}`);
    }
    let probed;
    try {
      probed = (await provider.probe()) ?? {};
    } catch (err) {
      throw new EngineError('ENGINE_UNAVAILABLE', `engine not available: ${resolved}: ${err?.message ?? err}`);
    }
    if (provider.expectedVersion !== undefined && probed.version !== provider.expectedVersion) {
      throw new EngineError(
        'ENGINE_VERSION_MISMATCH',
        `${resolved} version ${probed.version} does not match expected ${provider.expectedVersion}`,
        { expected: provider.expectedVersion, actual: probed.version },
      );
    }
    const declared = probed.capabilities ?? provider.capabilities ?? KNOWN_CAPABILITIES;
    const missing = capabilities.filter((c) => !declared.includes(c));
    if (missing.length) {
      throw new EngineError('UNSUPPORTED_CAPABILITY', `${resolved} does not support: ${missing.join(', ')}`, { missing });
    }
    let session;
    try {
      session = await provider.start();
    } catch (err) {
      throw new EngineError('ENGINE_START_FAILED', `${resolved} failed to start: ${err?.message ?? err}`);
    }
    const actual = session?.engine ?? probed.engine ?? resolved;
    return {
      engine: actual,
      requested: name,
      actual,
      version: probed.version,
      capabilities: [...declared],
      session,
    };
  }

  return { list: () => [...ENGINE_NAMES], select, available: () => concrete.filter((n) => providers[n]) };
}

export function stampReceipt(receipt, selection) {
  return { ...receipt, engine: selection.actual ?? selection.engine };
}

// ---- Engine selection with verified-capability negotiation ----
// Chromium is the default; automatic selection is off; an engine is only
// selected when every required capability is explicitly verified.

export const AUTO_SELECT = false;

function normalizeEngines(engines) {
  const list = Array.isArray(engines)
    ? engines
    : Object.entries(engines ?? {}).map(([id, e]) => ({ id, ...e }));
  const map = new Map();
  for (const e of list) {
    if (!e || typeof e.id !== 'string') throw new TypeError('engine entry needs a string id');
    map.set(e.id, Object.freeze({ id: e.id, enabled: e.enabled !== false, capabilities: Object.freeze({ ...(e.capabilities ?? {}) }) }));
  }
  return map;
}

/** Build a registry of `{ id, enabled, capabilities: { name: { verified } } }` entries. */
export function createRegistry({ engines = [] } = {}) {
  const map = normalizeEngines(engines);
  return { engines: map, get: (id) => map.get(id), has: (id) => map.has(id) };
}

export const defaultRegistry = createRegistry({
  engines: [{ id: DEFAULT_ENGINE, enabled: true, capabilities: Object.fromEntries(KNOWN_CAPABILITIES.map((c) => [c, { verified: true }])) }],
});

export function selectEngine({ registry = defaultRegistry, requested, requiredCapabilities = [] } = {}) {
  const id = requested ?? DEFAULT_ENGINE;
  const entry = registry.get(id);
  if (!entry || !entry.enabled) {
    throw new EngineError('ENGINE_UNAVAILABLE', `engine not available: ${String(id)}`, { requested: id, autoSelect: AUTO_SELECT });
  }
  const denied = requiredCapabilities.filter((c) => entry.capabilities[c]?.verified !== true);
  if (denied.length) {
    throw new EngineError('CAPABILITY_DENIED', `${id} has no verified capability: ${denied.join(', ')}`, { engineId: id, denied });
  }
  return { engineId: id, autoSelect: AUTO_SELECT };
}
