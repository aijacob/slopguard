// Name normalization per ecosystem. Every registry lookup and cache key goes
// through here.

// PEP 503: runs of -, _ and . collapse to a single "-", lowercased.
export function normalizePypi(name) {
  return String(name).trim().replace(/[-_.]+/g, '-').toLowerCase();
}

// npm: new package names must be lowercase, but some legacy packages
// (JSONStream, Base64...) are mixed case and the registry is case-sensitive,
// so lookups use the name exactly as written (trimmed). Comparison for
// typosquatting uses the lowercase form.
export function normalizeNpm(name) {
  return String(name).trim();
}

export function isValidNpmName(name) {
  if (!name || name.length > 214) return false;
  if (name.startsWith('.') || name.startsWith('_')) return false;
  if (/\s/.test(name)) return false;
  const m = /^(?:@([^/@]+)\/)?([^/@]+)$/.exec(name);
  if (!m) return false;
  const part = /^[a-zA-Z0-9][a-zA-Z0-9._~-]*$/;
  if (m[1] && !/^[a-zA-Z0-9._~-]+$/.test(m[1])) return false;
  return part.test(m[2]) || /^[a-zA-Z0-9._~-]+$/.test(m[2]);
}

// "@scope/name" -> "@scope%2Fname" for registry document URLs.
export function npmRegistryPath(name) {
  return name.startsWith('@') ? `@${encodeURIComponent(name.slice(1))}` : encodeURIComponent(name);
}

// crates.io treats names case-insensitively and "-" and "_" as equal.
export function normalizeCrate(name) {
  return String(name).trim().toLowerCase().replace(/_/g, '-');
}

export function normalizeGem(name) {
  return String(name).trim();
}

// Go module proxy case-encoding: every uppercase letter becomes "!" + lower.
export function goCaseEncode(path) {
  return String(path).replace(/[A-Z]/g, (c) => `!${c.toLowerCase()}`);
}

export function normalizeGo(path) {
  return String(path).trim().replace(/\/+$/, '');
}

// Standard library imports have no dot in the first path element
// (fmt, net/http, crypto/tls). Relative paths are local.
export function isGoExempt(path) {
  if (!path) return true;
  if (path.startsWith('.') || path.startsWith('/')) return true;
  if (path === 'std' || path === 'cmd' || path === 'all') return true;
  const first = path.split('/')[0];
  return !first.includes('.');
}

export function normalize(ecosystem, name) {
  switch (ecosystem) {
    case 'npm':
      return normalizeNpm(name);
    case 'pypi':
      return normalizePypi(name);
    case 'crates':
      return normalizeCrate(name);
    case 'rubygems':
      return normalizeGem(name);
    case 'go':
      return normalizeGo(name);
    default:
      return String(name).trim();
  }
}

// Key used for allowlist / blocklist / top-list comparisons.
export function compareKey(ecosystem, name) {
  return normalize(ecosystem, name).toLowerCase();
}
