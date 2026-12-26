import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { openProfile } from './profile.mjs';

/** engine: { newContext(): Promise<{ close(): Promise<void> }> } */
export function createSessionManager({ engine, tempRoot }) {
  const stats = { activeSessions: 0, activeContexts: 0, cleanedSessions: 0 };
  return {
    stats: () => ({ ...stats }),
    async withSession(options = {}, fn) {
      const persist = options.persist === true;
      const dir = options.profileDir ?? mkdtempSync(join(tempRoot, 'profile-'));
      const profile = openProfile(dir, { persist });
      stats.activeSessions++;
      let context;
      try {
        context = await engine.newContext({ profileDir: profile.dir });
        stats.activeContexts++;
        return await fn({ context, profile });
      } finally {
        try {
          if (context) {
            try { await context.close(); } finally { stats.activeContexts--; }
          }
        } finally {
          profile.close();
          stats.activeSessions--;
          stats.cleanedSessions++;
        }
      }
    },
  };
}
