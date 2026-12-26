import { mkdirSync, openSync, closeSync, writeSync, rmSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const LOCK_FILE = '.profile.lock';

function typedError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

/** Open a profile directory under an exclusive lock. Persistence is opt-in. */
export function openProfile(dir, { persist = false } = {}) {
  const root = resolve(dir);
  mkdirSync(root, { recursive: true });
  const lockPath = join(root, LOCK_FILE);
  let fd;
  try {
    fd = openSync(lockPath, 'wx');
  } catch (err) {
    if (err.code === 'EEXIST') throw typedError('PROFILE_LOCKED', `profile is locked: ${root}`);
    throw err;
  }
  writeSync(fd, String(process.pid));
  closeSync(fd);
  let closed = false;
  return {
    dir: root,
    persist: persist === true,
    close() {
      if (closed) return;
      closed = true;
      if (persist === true) rmSync(lockPath, { force: true });
      else rmSync(root, { recursive: true, force: true });
    },
    get closed() { return closed; },
    exists: () => existsSync(root),
  };
}
