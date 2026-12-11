import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './constants.js';
import { compareKey } from './names.js';

export const MIN_LENGTH = 5;
export const MAX_DISTANCE = 2;
const PREFIXES = ['py-', 'python-', 'node-', 'js-'];
const SUFFIXES = ['-js', '.js', '-dev', '-node', '-py', '-python', '-lib'];
const SEPARATORS = /[-_.]+/g;

const loaded = new Map();

export function topListFile(ecosystem) {
  return join(ROOT, 'data', `top-${ecosystem}.json`);
}

// Returns an index object, or null when no list ships for the ecosystem.
export function loadIndex(ecosystem, names) {
  if (!names && loaded.has(ecosystem)) return loaded.get(ecosystem);
  let list = names;
  if (!list) {
    const file = topListFile(ecosystem);
    if (!existsSync(file)) {
      loaded.set(ecosystem, null);
      return null;
    }
    try {
      list = JSON.parse(readFileSync(file, 'utf8')).names;
    } catch {
      loaded.set(ecosystem, null);
      return null;
    }
  }
  const index = buildIndex(ecosystem, list || []);
  if (!names) loaded.set(ecosystem, index);
  return index;
}

export function buildIndex(ecosystem, names) {
  const entries = [];
  const set = new Map();
  const stripped = new Map();
  const reordered = new Map();
  names.forEach((raw, rank) => {
    const key = compareKey(ecosystem, raw);
    if (set.has(key)) return;
    set.set(key, raw);
    entries.push({ key, raw, rank });
    const flat = key.replace(SEPARATORS, '');
    if (!stripped.has(flat)) stripped.set(flat, raw);
    const tokens = key.split(SEPARATORS).filter(Boolean);
    if (tokens.length > 1) {
      const sorted = [...tokens].sort().join(' ');
      if (!reordered.has(sorted)) reordered.set(sorted, { raw, order: tokens.join(' ') });
    }
  });
  return { ecosystem, entries, set, stripped, reordered };
}

// Optimal string alignment distance with an early exit once every cell in a
// row is above `max`.
export function damerauLevenshtein(a, b, max = Infinity) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const n = a.length;
  const m = b.length;
  let prev2 = new Array(m + 1).fill(0);
  let prev = Array.from({ length: m + 1 }, (_, j) => j);
  let cur = new Array(m + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= m; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    [prev2, prev, cur] = [prev, cur, prev2];
  }
  return prev[m];
}

// Returns { target, reason } or null.
export function findTyposquat(ecosystem, name, index = loadIndex(ecosystem)) {
  if (!index) return null;
  const key = compareKey(ecosystem, name);
  if (index.set.has(key)) return null;

  // Separator swaps: lodash_merge vs lodash.merge. PyPI normalization already
  // makes these the same project, so this only fires for other ecosystems.
  const flat = key.replace(SEPARATORS, '');
  if (flat.length >= 3 && index.stripped.has(flat)) {
    return { target: index.stripped.get(flat), reason: 'differs only in separators (- _ .)' };
  }

  // Prefix and suffix tricks: python-requests, express-js, axios-dev.
  for (const p of PREFIXES) {
    if (key.startsWith(p) && index.set.has(key.slice(p.length))) {
      return { target: index.set.get(key.slice(p.length)), reason: `adds the prefix "${p}"` };
    }
  }
  for (const s of SUFFIXES) {
    if (key.endsWith(s) && index.set.has(key.slice(0, -s.length))) {
      return { target: index.set.get(key.slice(0, -s.length)), reason: `adds the suffix "${s}"` };
    }
  }

  // Word reordering: dateutil-python vs python-dateutil.
  const tokens = key.split(SEPARATORS).filter(Boolean);
  if (tokens.length > 1) {
    const hit = index.reordered.get([...tokens].sort().join(' '));
    if (hit && hit.order !== tokens.join(' ')) return { target: hit.raw, reason: 'reorders the words of' };
  }

  if (key.length < MIN_LENGTH) return null;
  let best = null;
  for (const e of index.entries) {
    if (Math.abs(e.key.length - key.length) > MAX_DISTANCE) continue;
    const d = damerauLevenshtein(key, e.key, MAX_DISTANCE);
    if (d <= MAX_DISTANCE && (!best || d < best.d || (d === best.d && e.rank < best.rank))) {
      best = { d, raw: e.raw, rank: e.rank };
      if (d === 1 && e.rank < 50) break;
    }
  }
  if (best) return { target: best.raw, reason: `is ${best.d} edit${best.d === 1 ? '' : 's'} away from` };
  return null;
}

export function isTopPackage(ecosystem, name, index = loadIndex(ecosystem)) {
  return Boolean(index && index.set.has(compareKey(ecosystem, name)));
}
