import { request, unexpected } from '../http.js';
import { goCaseEncode, normalizeGo } from '../names.js';

export const DEFAULT_PROXY = 'https://proxy.golang.org';

// First http(s) entry of GOPROXY, else the public proxy.
export function proxyBase(env = process.env) {
  const raw = env.GOPROXY || '';
  for (const part of raw.split(/[,|]/)) {
    const p = part.trim();
    if (/^https?:\/\//.test(p)) return p.replace(/\/+$/, '');
  }
  return DEFAULT_PROXY;
}

// Mirrors the go command's GOPRIVATE / GONOPROXY glob matching on path prefixes.
export function isPrivate(path, env = process.env, extra = []) {
  const patterns = [env.GOPRIVATE, env.GONOPROXY, ...extra]
    .filter(Boolean)
    .join(',')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (!patterns.length) return false;
  const parts = path.split('/');
  return patterns.some((pat) => {
    const pp = pat.split('/');
    if (pp.length > parts.length) return false;
    return pp.every((seg, i) => globSegment(seg, parts[i]));
  });
}

function globSegment(pattern, value) {
  const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]')}$`);
  return re.test(value);
}

// "golang.org/x/tools/cmd/goimports" is a package inside the module
// "golang.org/x/tools". Every prefix with at least two elements is a candidate.
export function moduleCandidates(path) {
  const parts = normalizeGo(path).split('/');
  const out = [];
  for (let i = parts.length; i >= 2; i--) out.push(parts.slice(0, i).join('/'));
  return out;
}

function compareSemver(a, b) {
  const pa = a.replace(/^v/, '').split(/[.+-]/);
  const pb = b.replace(/^v/, '').split(/[.+-]/);
  for (let i = 0; i < 3; i++) {
    const d = (parseInt(pa[i], 10) || 0) - (parseInt(pb[i], 10) || 0);
    if (d) return d;
  }
  return a.length - b.length;
}

export async function lookup(path, opts = {}) {
  const base = opts.goProxy || proxyBase();
  const candidates = moduleCandidates(path);
  const results = await Promise.all(
    candidates.map(async (mod) => {
      const url = `${base}/${goCaseEncode(mod)}/@latest`;
      const res = await request(url, opts);
      if (res.notFound) return null;
      if (!res.ok) throw unexpected(res, url);
      return { mod, info: res.json() };
    }),
  );
  const hit = results.find(Boolean);
  if (!hit) return { ecosystem: 'go', name: normalizeGo(path), exists: false };

  const enc = goCaseEncode(hit.mod);
  const latest = hit.info && hit.info.Version;
  const [firstPublished, deprecated] = await Promise.all([
    firstVersionTime(base, enc, opts).catch(() => null),
    latest ? deprecation(base, enc, latest, opts).catch(() => null) : null,
  ]);
  return {
    ecosystem: 'go',
    name: normalizeGo(path),
    module: hit.mod,
    exists: true,
    latestVersion: latest || null,
    firstPublished: firstPublished || null,
    weeklyDownloads: null,
    deprecated,
  };
}

async function firstVersionTime(base, enc, opts) {
  const res = await request(`${base}/${enc}/@v/list`, opts);
  if (!res.ok) return null;
  const versions = res.body.split('\n').map((s) => s.trim()).filter(Boolean);
  if (!versions.length) return null;
  versions.sort(compareSemver);
  const info = await request(`${base}/${enc}/@v/${versions[0]}.info`, opts);
  if (!info.ok) return null;
  return info.json().Time || null;
}

async function deprecation(base, enc, version, opts) {
  const res = await request(`${base}/${enc}/@v/${version}.mod`, opts);
  if (!res.ok) return null;
  const m = /^\s*\/\/\s*Deprecated:\s*(.*)$/m.exec(res.body);
  return m ? m[1].trim() || 'module is marked deprecated' : null;
}
