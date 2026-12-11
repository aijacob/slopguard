import { request, unexpected } from '../http.js';
import { normalizeCrate } from '../names.js';

export const API = 'https://crates.io/api/v1/crates';

// crates.io rejects requests without a User-Agent; http.js always sends one.
export async function lookup(name, opts = {}) {
  const norm = normalizeCrate(name);
  const url = `${API}/${encodeURIComponent(norm)}`;
  const res = await request(url, opts);
  if (res.notFound) return { ecosystem: 'crates', name: norm, exists: false };
  if (!res.ok) throw unexpected(res, url);
  const body = res.json();
  const crate = body && body.crate;
  if (!crate) throw unexpected({ status: 'malformed crate document' }, url);
  const versions = Array.isArray(body.versions) ? body.versions : [];
  const allYanked = versions.length > 0 && versions.every((v) => v.yanked);
  const recent = typeof crate.recent_downloads === 'number' ? crate.recent_downloads : null;
  return {
    ecosystem: 'crates',
    name: crate.name || norm,
    exists: true,
    latestVersion: crate.max_stable_version || crate.max_version || null,
    firstPublished: crate.created_at || null,
    // recent_downloads covers the last 90 days; scaled to a weekly figure.
    weeklyDownloads: recent === null ? null : Math.round(recent / (90 / 7)),
    yanked: crate.yanked === true || allYanked ? 'every version is yanked' : null,
  };
}
