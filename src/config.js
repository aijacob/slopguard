import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { ECOSYSTEMS, resolveEcosystem } from './constants.js';
import { compareKey } from './names.js';

export const CONFIG_FILE = '.slopguard.json';

export const DEFAULTS = Object.freeze({
  allowlist: [],
  blocklist: [],
  minAgeDays: 30,
  minWeeklyDownloads: 100,
  failClosed: false,
  disabledEcosystems: [],
  goPrivate: [],
});

const KNOWN = new Set(Object.keys(DEFAULTS).concat(['$schema']));

// Walks up from `start` to the filesystem root looking for .slopguard.json.
export function findConfig(start) {
  let dir = resolve(start || process.cwd());
  for (;;) {
    const file = join(dir, CONFIG_FILE);
    if (existsSync(file)) return file;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

// Returns { config, warnings, file }. Never throws: a bad file or bad field
// produces a warning and the default for that field.
export function loadConfig(start, { env = process.env } = {}) {
  const warnings = [];
  const file = env.SLOPGUARD_CONFIG || findConfig(start);
  if (!file) return { config: { ...DEFAULTS }, warnings, file: null };
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    warnings.push(`slopguard: could not read ${file} (${err.message}); using defaults`);
    return { config: { ...DEFAULTS }, warnings, file };
  }
  return { ...validateConfig(raw, warnings, file), file };
}

export function validateConfig(raw, warnings = [], file = CONFIG_FILE) {
  const config = { ...DEFAULTS };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    warnings.push(`slopguard: ${file} must contain a JSON object; using defaults`);
    return { config, warnings };
  }
  for (const key of Object.keys(raw)) {
    if (!KNOWN.has(key)) warnings.push(`slopguard: unknown key "${key}" in ${file} ignored`);
  }
  const bad = (key, why) => warnings.push(`slopguard: "${key}" in ${file} ${why}; using default`);

  for (const key of ['allowlist', 'blocklist']) {
    if (raw[key] === undefined) continue;
    if (!Array.isArray(raw[key]) || !raw[key].every((x) => typeof x === 'string' && x.trim())) {
      bad(key, 'must be an array of strings like "npm:left-pad" or "left-pad"');
      continue;
    }
    config[key] = raw[key].map((s) => s.trim());
  }
  for (const key of ['minAgeDays', 'minWeeklyDownloads']) {
    if (raw[key] === undefined) continue;
    if (typeof raw[key] !== 'number' || !Number.isFinite(raw[key]) || raw[key] < 0) {
      bad(key, 'must be a number >= 0');
      continue;
    }
    config[key] = raw[key];
  }
  if (raw.failClosed !== undefined) {
    if (typeof raw.failClosed !== 'boolean') bad('failClosed', 'must be true or false');
    else config.failClosed = raw.failClosed;
  }
  if (raw.disabledEcosystems !== undefined) {
    const list = Array.isArray(raw.disabledEcosystems) ? raw.disabledEcosystems.map(resolveEcosystem) : null;
    if (!list || list.some((e) => !e)) bad('disabledEcosystems', `must be an array drawn from ${ECOSYSTEMS.join(', ')}`);
    else config.disabledEcosystems = [...new Set(list)];
  }
  if (raw.goPrivate !== undefined) {
    if (!Array.isArray(raw.goPrivate) || !raw.goPrivate.every((x) => typeof x === 'string')) bad('goPrivate', 'must be an array of module path globs');
    else config.goPrivate = raw.goPrivate;
  }
  return { config, warnings };
}

// "npm:left-pad" matches only npm; "left-pad" matches every ecosystem.
export function listMatches(list, ecosystem, key) {
  return list.some((entry) => {
    const i = entry.indexOf(':');
    if (i > 0) {
      const eco = resolveEcosystem(entry.slice(0, i));
      if (eco) return eco === ecosystem && compareKey(ecosystem, entry.slice(i + 1)) === key;
    }
    return compareKey(ecosystem, entry) === key;
  });
}
