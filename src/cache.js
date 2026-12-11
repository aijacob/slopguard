import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';

export const FOUND_TTL_MS = 24 * 60 * 60 * 1000;
export const NOT_FOUND_TTL_MS = 60 * 60 * 1000;

export function cacheRoot(env = process.env, plat = platform()) {
  if (env.SLOPGUARD_CACHE_DIR) return env.SLOPGUARD_CACHE_DIR;
  let base;
  if (plat === 'win32') base = env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
  else if (plat === 'darwin') base = join(homedir(), 'Library', 'Caches');
  else base = env.XDG_CACHE_HOME || join(homedir(), '.cache');
  return join(base, 'slopguard');
}

function keyPath(root, ecosystem, name) {
  const hash = createHash('sha256').update(`${ecosystem}\0${name}`).digest('hex').slice(0, 32);
  return join(root, 'v1', ecosystem, `${hash}.json`);
}

export function createCache({ root = cacheRoot(), now = () => Date.now(), disabled = false } = {}) {
  return {
    root,
    get(ecosystem, name) {
      if (disabled) return null;
      try {
        const entry = JSON.parse(readFileSync(keyPath(root, ecosystem, name), 'utf8'));
        if (!entry || typeof entry.expires !== 'number' || entry.expires <= now()) return null;
        return entry.data;
      } catch {
        return null;
      }
    },
    set(ecosystem, name, data) {
      if (disabled) return;
      const file = keyPath(root, ecosystem, name);
      const ttl = data && data.exists === false ? NOT_FOUND_TTL_MS : FOUND_TTL_MS;
      try {
        mkdirSync(join(root, 'v1', ecosystem), { recursive: true });
        // Write then rename so a concurrent hook never reads half a file.
        const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
        writeFileSync(tmp, JSON.stringify({ expires: now() + ttl, data }));
        renameSync(tmp, file);
      } catch {
        // A read-only or full disk must never break a check.
      }
    },
    clear() {
      rmSync(join(root, 'v1'), { recursive: true, force: true });
    },
  };
}
