import { request, unexpected } from '../http.js';

export const API = 'https://rubygems.org/api/v1';

export async function lookup(name, opts = {}) {
  const gemUrl = `${API}/gems/${encodeURIComponent(name)}.json`;
  const versionsUrl = `${API}/versions/${encodeURIComponent(name)}.json`;
  const [gemRes, versionsRes] = await Promise.all([
    request(gemUrl, opts),
    request(versionsUrl, opts).catch(() => null),
  ]);
  // RubyGems answers 404 for names that never existed and for gems whose
  // every version was yanked. Either way it cannot be installed.
  if (gemRes.notFound) return { ecosystem: 'rubygems', name, exists: false };
  if (!gemRes.ok) throw unexpected(gemRes, gemUrl);
  const gem = gemRes.json();
  if (!gem || !gem.name) throw unexpected({ status: 'malformed gem document' }, gemUrl);

  let firstPublished = null;
  if (versionsRes && versionsRes.ok) {
    try {
      for (const v of versionsRes.json()) {
        if (v.created_at && (!firstPublished || v.created_at < firstPublished)) firstPublished = v.created_at;
      }
    } catch {
      firstPublished = null;
    }
  }
  return {
    ecosystem: 'rubygems',
    name: gem.name,
    exists: true,
    latestVersion: gem.version || null,
    firstPublished,
    weeklyDownloads: null,
    yanked: gem.yanked ? `latest version ${gem.version} is yanked` : null,
  };
}
