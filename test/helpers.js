import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TEST_DIR = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(TEST_DIR, '..');
export const FIXTURES = join(TEST_DIR, 'fixtures');

export function fixture(name) {
  return readFileSync(join(FIXTURES, 'registry', name), 'utf8');
}

export function tempDir(prefix = 'slopguard-test-') {
  return mkdtempSync(join(tmpdir(), prefix));
}

// routes: { url: { status, body } | 'timeout' | 'reset' | (url) => response }
// Unknown URLs answer 404 so a missing route is loud in assertions.
export function mockFetch(routes, calls = []) {
  return async (url, init = {}) => {
    calls.push({ url, headers: init.headers || {} });
    let route = routes[url];
    if (typeof route === 'function') route = route(url);
    if (route === undefined) route = { status: 404, body: '{"error":"Not found"}' };
    if (route === 'timeout') {
      const err = new Error('The operation was aborted due to timeout');
      err.name = 'TimeoutError';
      throw err;
    }
    if (route === 'reset') {
      const err = new TypeError('fetch failed');
      err.cause = { code: 'ECONNRESET' };
      throw err;
    }
    const body = route.body ?? '';
    return {
      status: route.status ?? 200,
      async text() {
        return typeof body === 'string' ? body : JSON.stringify(body);
      },
    };
  };
}

export const NPM = 'https://registry.npmjs.org';
export const NPM_DL = 'https://api.npmjs.org/downloads/point/last-week';

// A tiny npm world for hook and check tests.
export function npmRoutes({ now = Date.now() } = {}) {
  const old = new Date(now - 3 * 365 * 86400000).toISOString();
  const fresh = new Date(now - 3 * 86400000).toISOString();
  return {
    [`${NPM}/lodash/latest`]: { body: fixture('npm-lodash-latest.json') },
    [`${NPM_DL}/lodash`]: { body: fixture('npm-lodash-downloads.json') },
    [`${NPM}/esbuild/latest`]: { body: fixture('npm-esbuild-latest.json') },
    [`${NPM_DL}/esbuild`]: { body: { downloads: 90000000, package: 'esbuild' } },
    [`${NPM}/request/latest`]: { body: fixture('npm-request-latest.json') },
    [`${NPM_DL}/request`]: { body: { downloads: 15000000, package: 'request' } },
    [`${NPM}/brand-new-pkg/latest`]: { body: { name: 'brand-new-pkg', version: '1.0.0' } },
    [`${NPM_DL}/brand-new-pkg`]: { body: { downloads: 12, package: 'brand-new-pkg' } },
    [`${NPM}/brand-new-pkg`]: { body: { name: 'brand-new-pkg', time: { created: fresh } } },
    [`${NPM}/quiet-old-pkg/latest`]: { body: { name: 'quiet-old-pkg', version: '2.0.0' } },
    [`${NPM_DL}/quiet-old-pkg`]: { body: { downloads: 5000, package: 'quiet-old-pkg' } },
    [`${NPM}/quiet-old-pkg`]: { body: { name: 'quiet-old-pkg', time: { created: old } } },
  };
}
