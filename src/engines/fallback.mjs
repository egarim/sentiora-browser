// Fallback policy: only before dispatch, or for safe reads. An uncertain
// write (post-dispatch or unknown phase) is never replayed.

export function canFallback({ error, operation } = {}) {
  if (operation === 'read') return true;
  if (operation === 'write') return error?.phase === 'pre-dispatch';
  return false;
}

export async function runWithFallback({ operation, primary, fallback }) {
  try {
    return { engineId: primary.id, result: await primary.run() };
  } catch (error) {
    if (!fallback || !canFallback({ error, operation })) throw error;
    return { engineId: fallback.id, result: await fallback.run() };
  }
}
