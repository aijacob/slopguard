import { malformed, request, unexpected } from '../http.js';
import { npmRegistryPath } from '../names.js';

export const REGISTRY = 'https://registry.npmjs.org';
export const DOWNLOADS = 'https://api.npmjs.org/downloads/point/last-week';
const INSTALL_SCRIPTS = ['preinstall', 'install', 'postinstall'];
// Fetching the full packument (for the first-publish date) can be several MB
// for very popular packages, and those are not the ones that are days old.
const AGE_LOOKUP_MAX_WEEKLY = 50000;

export async function lookup(name, opts = {}) {
  const path = npmRegistryPath(name);
  const latestUrl = `${REGISTRY}/${path}/latest`;
  const [latestRes, downloads] = await Promise.all([
    request(latestUrl, opts),
    weeklyDownloads(name, opts).catch(() => null),
  ]);

  if (latestRes.notFound) {
    // A package can exist without a "latest" dist-tag; confirm with the
    // abbreviated document before calling it missing.
    const docUrl = `${REGISTRY}/${path}`;
    const doc = await request(docUrl, { ...opts, headers: { Accept: 'application/vnd.npm.install-v1+json' } });
    if (doc.notFound) return { ecosystem: 'npm', name, exists: false };
    if (!doc.ok) throw unexpected(doc, docUrl);
    const body = doc.json();
    const versions = Object.keys(body.versions || {});
    if (!versions.length) return { ecosystem: 'npm', name, exists: false };
    return { ecosystem: 'npm', name, exists: true, weeklyDownloads: downloads, firstPublished: null };
  }
  if (!latestRes.ok) throw unexpected(latestRes, latestUrl);
  const latest = latestRes.json();
  if (!latest || typeof latest !== 'object' || !latest.version) {
    throw malformed(latestUrl, 'latest document');
  }

  let firstPublished = null;
  if (downloads === null || downloads < AGE_LOOKUP_MAX_WEEKLY) {
    firstPublished = await firstPublishDate(name, opts).catch(() => null);
  }

  const scripts = {};
  for (const key of INSTALL_SCRIPTS) {
    if (latest.scripts && typeof latest.scripts[key] === 'string') scripts[key] = latest.scripts[key];
  }
  // npm runs "node-gyp rebuild" on its own when a package ships binding.gyp
  // and declares no install script; the registry exposes that as gypfile.
  if (latest.gypfile && !scripts.install && !scripts.preinstall) scripts.install = 'node-gyp rebuild (implicit, package has binding.gyp)';

  const securityHolding =
    /-security$/.test(latest.version) || /security holding package/i.test(String(latest.description || ''));

  return {
    ecosystem: 'npm',
    name,
    exists: true,
    latestVersion: latest.version,
    weeklyDownloads: downloads,
    firstPublished,
    deprecated: typeof latest.deprecated === 'string' && latest.deprecated ? latest.deprecated : null,
    installScripts: Object.keys(scripts).length ? scripts : null,
    securityHolding,
  };
}

export async function weeklyDownloads(name, opts = {}) {
  const url = `${DOWNLOADS}/${name}`;
  const res = await request(url, opts);
  // 404 here can also mean "too new to be counted yet", so it is unknown, not 0.
  if (res.notFound) return null;
  if (!res.ok) throw unexpected(res, url);
  const body = res.json();
  return typeof body.downloads === 'number' ? body.downloads : null;
}

export async function firstPublishDate(name, opts = {}) {
  const url = `${REGISTRY}/${npmRegistryPath(name)}`;
  const res = await request(url, opts);
  if (!res.ok) return null;
  const body = res.json();
  return (body.time && body.time.created) || null;
}
