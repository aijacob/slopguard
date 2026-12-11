import { request, unexpected } from '../http.js';
import { normalizePypi } from '../names.js';

export const API = 'https://pypi.org/pypi';

export async function lookup(name, opts = {}) {
  const norm = normalizePypi(name);
  const url = `${API}/${encodeURIComponent(norm)}/json`;
  const res = await request(url, opts);
  if (res.notFound) return { ecosystem: 'pypi', name: norm, exists: false };
  if (!res.ok) throw unexpected(res, url);
  const body = res.json();
  if (!body || !body.info) throw unexpected({ status: 'malformed project document' }, url);

  let earliest = null;
  let files = 0;
  let yankedFiles = 0;
  for (const list of Object.values(body.releases || {})) {
    for (const f of list || []) {
      files++;
      if (f.yanked) yankedFiles++;
      const t = f.upload_time_iso_8601 || (f.upload_time ? `${f.upload_time}Z` : null);
      if (t && (!earliest || t < earliest)) earliest = t;
    }
  }

  let yanked = null;
  if (files > 0 && yankedFiles === files) yanked = 'every release is yanked';
  else if (body.info.yanked) yanked = `latest release ${body.info.version} is yanked${body.info.yanked_reason ? `: ${body.info.yanked_reason}` : ''}`;

  return {
    ecosystem: 'pypi',
    name: norm,
    exists: true,
    latestVersion: body.info.version || null,
    firstPublished: earliest,
    weeklyDownloads: null,
    yanked,
    noFiles: files === 0,
  };
}
