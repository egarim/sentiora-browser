import { existsSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Pinned metadata. The sha256 is the pinned digest a local Blood binary must match;
// it is a placeholder pin until a reviewed release artifact is recorded by a person.
export const BLOOD_MANIFEST = Object.freeze({
  name: 'blood',
  version: '0.1.0',
  sha256: '0000000000000000000000000000000000000000000000000000000000000000',
  license: 'UNKNOWN-PENDING-REVIEW',
  enabledByDefault: false,
});

export const BLOOD_CAPABILITIES = Object.freeze(['page.load', 'page.snapshot']);

const REMOTE = /^[a-z][a-z0-9+.-]*:\/\//i;

export function createBloodAdapter(options = {}) {
  // Credentials and env are deliberately never read or stored.
  const enabled = options.enabled === true;
  const binaryPath = typeof options.binaryPath === 'string' ? options.binaryPath : undefined;

  return {
    enabled,
    manifest: BLOOD_MANIFEST,
    capabilities: BLOOD_CAPABILITIES,
    async probe() {
      if (!enabled) return { status: 'NOT_RUN', code: 'BLOOD_DISABLED' };
      if (!binaryPath) return { status: 'NOT_RUN', code: 'BLOOD_BINARY_MISSING' };
      if (REMOTE.test(binaryPath)) return { status: 'ERROR', code: 'LOCAL_BINARY_REQUIRED' };
      if (!existsSync(binaryPath) || !statSync(binaryPath).isFile()) {
        return { status: 'NOT_RUN', code: 'BLOOD_BINARY_MISSING' };
      }
      const digest = createHash('sha256').update(readFileSync(binaryPath)).digest('hex');
      if (digest !== BLOOD_MANIFEST.sha256) return { status: 'ERROR', code: 'BLOOD_HASH_MISMATCH' };
      return { status: 'OK', code: 'BLOOD_READY', capabilities: [...BLOOD_CAPABILITIES] };
    },
    async invoke(capability) {
      if (!enabled) return { ok: false, error: { code: 'BLOOD_DISABLED', capability } };
      if (!BLOOD_CAPABILITIES.includes(capability)) {
        return { ok: false, error: { code: 'UNSUPPORTED_CAPABILITY', capability } };
      }
      return { ok: false, error: { code: 'NOT_IMPLEMENTED', capability } };
    },
  };
}
