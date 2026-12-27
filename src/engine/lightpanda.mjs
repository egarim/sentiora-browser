// Optional Lightpanda provider. Off unless the caller passes `enabled: true`;
// the environment is never read. This module never downloads, installs or
// executes a Lightpanda binary: it only hashes a local file the caller points at.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

// Pinned metadata. The sha256 is a placeholder pin until a person records the
// digest of a reviewed release artifact; any real binary fails verification until then.
export const LIGHTPANDA_DESCRIPTOR = Object.freeze({
  id: 'lightpanda',
  version: '0.2.0',
  sha256: '0000000000000000000000000000000000000000000000000000000000000000',
  license: 'AGPL-3.0',
  enabledByDefault: false,
});

export const ALLOWED_LICENSES = Object.freeze(['AGPL-3.0']);
export const LIGHTPANDA_CAPABILITIES = Object.freeze(['navigate', 'snapshot', 'click', 'type']);
export const FORBIDDEN_FIELDS = Object.freeze(['credentials', 'cookies', 'secrets', 'screenshot']);

const REMOTE = /^[a-z][a-z0-9+.-]*:\/\//i;

export function verifyLightpandaArtifact({ bytes, descriptor = LIGHTPANDA_DESCRIPTOR } = {}) {
  if (!ALLOWED_LICENSES.includes(descriptor?.license)) {
    return { ok: false, error: { code: 'LICENSE_NOT_ALLOWED' } };
  }
  if (!Buffer.isBuffer(bytes) && !(bytes instanceof Uint8Array)) {
    return { ok: false, error: { code: 'HASH_MISMATCH' } };
  }
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== descriptor.sha256) {
    return { ok: false, error: { code: 'HASH_MISMATCH' } };
  }
  return { ok: true };
}

export function validateLightpandaRequest(request) {
  if (request === null || typeof request !== 'object' || Array.isArray(request)) {
    return { ok: false, error: { code: 'INVALID_INPUT', field: 'request' } };
  }
  for (const field of FORBIDDEN_FIELDS) {
    if (!Object.hasOwn(request, field)) continue;
    const value = request[field];
    if (field === 'screenshot' && (value === false || value === undefined)) continue;
    return { ok: false, error: { code: 'FORBIDDEN_INPUT', field } };
  }
  if (request.url !== undefined) {
    let url;
    try {
      url = new URL(request.url);
    } catch {
      return { ok: false, error: { code: 'INVALID_INPUT', field: 'url' } };
    }
    if (url.username || url.password) {
      return { ok: false, error: { code: 'FORBIDDEN_INPUT', field: 'credentials' } };
    }
  }
  return { ok: true };
}

export function probeLightpanda({ binaryPath, descriptor = LIGHTPANDA_DESCRIPTOR } = {}) {
  if (typeof binaryPath !== 'string' || binaryPath.length === 0) {
    return { status: 'NOT_RUN', reason: 'BINARY_MISSING' };
  }
  if (REMOTE.test(binaryPath)) return { status: 'ERROR', reason: 'LOCAL_BINARY_REQUIRED' };
  try {
    if (!existsSync(binaryPath) || !statSync(binaryPath).isFile()) {
      return { status: 'NOT_RUN', reason: 'BINARY_MISSING' };
    }
    const verified = verifyLightpandaArtifact({ bytes: readFileSync(binaryPath), descriptor });
    if (!verified.ok) return { status: 'ERROR', reason: verified.error.code };
  } catch (err) {
    return { status: 'NOT_RUN', reason: 'BINARY_UNREADABLE', message: String(err?.message ?? err) };
  }
  return { status: 'OK', version: descriptor.version, capabilities: [...LIGHTPANDA_CAPABILITIES] };
}

export function createLightpandaProvider(options = {}) {
  // Credentials, cookies, secrets and env are deliberately never read or stored.
  const enabled = options.enabled === true;
  const binaryPath = typeof options.binaryPath === 'string' ? options.binaryPath : undefined;
  const workDir = typeof options.workDir === 'string' ? options.workDir : path.join(os.tmpdir(), 'sentiora-lightpanda');
  const disabled = (capability) => ({ ok: false, error: { code: 'LIGHTPANDA_DISABLED', capability } });

  return {
    id: LIGHTPANDA_DESCRIPTOR.id,
    enabled,
    descriptor: LIGHTPANDA_DESCRIPTOR,
    capabilities: LIGHTPANDA_CAPABILITIES,
    supports(capability) {
      return LIGHTPANDA_CAPABILITIES.includes(capability);
    },
    probe() {
      if (!enabled) return { status: 'NOT_RUN', reason: 'DISABLED' };
      return probeLightpanda({ binaryPath });
    },
    async invoke(capability, request = {}) {
      if (!enabled) return disabled(capability);
      if (!LIGHTPANDA_CAPABILITIES.includes(capability)) {
        return { ok: false, error: { code: 'UNSUPPORTED_CAPABILITY', capability } };
      }
      const valid = validateLightpandaRequest(request);
      if (!valid.ok) return valid;
      // No binary is driven from this module; never report empty success.
      return { ok: false, error: { code: 'NOT_IMPLEMENTED', capability } };
    },
    async createSession() {
      if (!enabled) throw Object.assign(new Error('lightpanda is disabled'), { code: 'LIGHTPANDA_DISABLED' });
      mkdirSync(workDir, { recursive: true });
      const profileDir = mkdtempSync(path.join(workDir, 'lightpanda-profile-'));
      return {
        engine: LIGHTPANDA_DESCRIPTOR.id,
        profileDir,
        async close() {
          rmSync(profileDir, { recursive: true, force: true });
        },
      };
    },
  };
}

// Adds a registry entry only for an explicitly enabled provider; otherwise
// returns the providers unchanged so the registry reports ENGINE_UNAVAILABLE.
export function registerLightpanda(providers, provider) {
  if (!provider || provider.enabled !== true) return { ...providers };
  return {
    ...providers,
    lightpanda: {
      expectedVersion: LIGHTPANDA_DESCRIPTOR.version,
      capabilities: [...LIGHTPANDA_CAPABILITIES],
      async probe() {
        const r = provider.probe();
        if (r.status !== 'OK') throw new Error(`lightpanda ${r.status}: ${r.reason}`);
        return { version: r.version, capabilities: r.capabilities, engine: LIGHTPANDA_DESCRIPTOR.id };
      },
      start: () => provider.createSession(),
    },
  };
}
