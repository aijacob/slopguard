import { REGISTRY_LABEL } from './constants.js';
import { listMatches } from './config.js';
import { NetworkError } from './http.js';
import { compareKey, isGoExempt, normalize } from './names.js';
import { lookup as registryLookup } from './registries/index.js';
import { isPrivate } from './registries/go.js';
import { findTyposquat } from './typosquat.js';

const DAY = 24 * 60 * 60 * 1000;
// A package pulling this many weekly downloads is not a fresh squat; skip the
// typosquat heuristic for it (only where download counts exist).
export const TYPOSQUAT_POPULARITY_EXEMPT = 10000;
const CONCURRENCY = 12;
const SCRIPT_PREVIEW = 200;

const RANK = { allow: 0, ask: 1, deny: 2 };

export function combine(decisions) {
  let out = 'allow';
  for (const d of decisions) if (RANK[d] > RANK[out]) out = d;
  return out;
}

export function denyMessage(name, ecosystem) {
  return `slopguard: ${name} does not exist on ${REGISTRY_LABEL[ecosystem]}. It is likely hallucinated. Do not create it or substitute a similar name; ask the user.`;
}

function truncate(s, n = SCRIPT_PREVIEW) {
  const one = String(s).replace(/\s+/g, ' ').trim();
  return one.length > n ? `${one.slice(0, n)}...` : one;
}

// Pure evaluation of registry data against the config. Exported for tests.
export function evaluate(target, info, config, { now = Date.now(), typosquat = findTyposquat } = {}) {
  const { ecosystem, name } = target;
  const reasons = [];
  if (!info.exists) {
    return [{ level: 'deny', code: 'not-found', message: denyMessage(name, ecosystem) }];
  }
  const popular = typeof info.weeklyDownloads === 'number' && info.weeklyDownloads >= TYPOSQUAT_POPULARITY_EXEMPT;
  if (!popular) {
    const squat = typosquat(ecosystem, name);
    if (squat) {
      reasons.push({
        level: 'ask',
        code: 'typosquat',
        message: `${name} ${squat.reason} the popular package ${squat.target}. It may be a typosquat; did you mean ${squat.target}?`,
        target: squat.target,
      });
    }
  }
  if (info.firstPublished) {
    const ageDays = Math.floor((now - Date.parse(info.firstPublished)) / DAY);
    if (Number.isFinite(ageDays) && ageDays < config.minAgeDays) {
      reasons.push({
        level: 'ask',
        code: 'new-package',
        message: `${name} was first published ${ageDays === 0 ? 'today' : `${ageDays} day${ageDays === 1 ? '' : 's'} ago`} (under ${config.minAgeDays} days).`,
      });
    }
  }
  if (typeof info.weeklyDownloads === 'number' && info.weeklyDownloads < config.minWeeklyDownloads) {
    reasons.push({
      level: 'ask',
      code: 'low-downloads',
      message: `${name} has about ${info.weeklyDownloads} weekly downloads (under ${config.minWeeklyDownloads}).`,
    });
  }
  if (info.installScripts) {
    const parts = Object.entries(info.installScripts).map(([k, v]) => `${k}: ${v}`);
    reasons.push({
      level: 'ask',
      code: 'install-script',
      message: `${name}@${info.latestVersion || 'latest'} runs code at install time (${truncate(parts.join('; '))}).`,
    });
  }
  if (info.securityHolding) {
    reasons.push({
      level: 'ask',
      code: 'security-holding',
      message: `${name} is an npm security placeholder (${info.latestVersion}); npm removed the original package, usually for malware.`,
    });
  }
  if (info.deprecated) {
    reasons.push({ level: 'ask', code: 'deprecated', message: `${name} is deprecated: ${truncate(info.deprecated)}` });
  }
  if (info.yanked) {
    reasons.push({ level: 'ask', code: 'yanked', message: `${name}: ${info.yanked}.` });
  }
  if (info.noFiles) {
    reasons.push({ level: 'ask', code: 'no-files', message: `${name} exists on ${REGISTRY_LABEL[ecosystem]} but has no downloadable files.` });
  }
  return reasons;
}

async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}

// targets: [{ ecosystem, name, file?, line?, via? }]
// Returns { decision, results, warnings }.
export async function checkTargets(targets, ctx) {
  const { config, cache, fetchImpl, timeoutMs, now = Date.now(), env = process.env } = ctx;
  const warnings = [];
  const unique = new Map();
  for (const t of targets) {
    // normalize() keeps case where the registry is case-sensitive (npm legacy
    // names like JSONStream, Go module paths), so distinct packages never share
    // a cache entry.
    const name = normalize(t.ecosystem, t.name);
    const key = `${t.ecosystem}:${name}`;
    if (!unique.has(key)) unique.set(key, { ...t, name, key, occurrences: [t] });
    else unique.get(key).occurrences.push(t);
  }

  const results = await mapLimit([...unique.values()], CONCURRENCY, async (target) => {
    const { ecosystem, name } = target;
    const key = compareKey(ecosystem, name);
    const result = { target, decision: 'allow', reasons: [], info: null, skipped: null };

    if (config.disabledEcosystems.includes(ecosystem)) {
      result.skipped = 'ecosystem disabled in config';
      return result;
    }
    if (listMatches(config.blocklist, ecosystem, key)) {
      result.decision = 'deny';
      result.reasons.push({ level: 'deny', code: 'blocklist', message: `slopguard: ${name} is on the blocklist in .slopguard.json. Do not install it; ask the user.` });
      return result;
    }
    if (listMatches(config.allowlist, ecosystem, key)) {
      result.skipped = 'allowlisted';
      return result;
    }
    if (ecosystem === 'go' && isGoExempt(name)) {
      result.skipped = 'Go standard library or relative path';
      return result;
    }
    if (ecosystem === 'go' && isPrivate(name, env, config.goPrivate)) {
      result.skipped = 'private Go module (GOPRIVATE)';
      return result;
    }

    let info = cache ? cache.get(ecosystem, name) : null;
    if (!info) {
      try {
        info = await registryLookup(ecosystem, name, { fetchImpl, timeoutMs });
        if (cache) cache.set(ecosystem, name, info);
      } catch (err) {
        const why = err instanceof NetworkError ? err.message : `internal error: ${err && err.message}`;
        warnings.push(`slopguard: could not verify ${ecosystem}:${name} (${why})`);
        if (config.failClosed) {
          result.decision = 'ask';
          result.reasons.push({ level: 'ask', code: 'unverified', message: `${name} could not be verified on ${REGISTRY_LABEL[ecosystem]} (${why}); failClosed is on.` });
        } else {
          result.skipped = 'unverified (network), fail-open';
        }
        return result;
      }
    }
    result.info = info;
    result.reasons = evaluate(target, info, config, { now });
    result.decision = combine(result.reasons.map((r) => r.level));
    return result;
  });

  return { decision: combine(results.map((r) => r.decision)), results, warnings };
}
