import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NetworkError } from '../src/http.js';
import { goCaseEncode, isGoExempt, normalizeCrate, normalizePypi, npmRegistryPath } from '../src/names.js';
import * as crates from '../src/registries/crates.js';
import * as go from '../src/registries/go.js';
import * as npm from '../src/registries/npm.js';
import * as pypi from '../src/registries/pypi.js';
import * as rubygems from '../src/registries/rubygems.js';
import { fixture, mockFetch, NPM, NPM_DL } from './helpers.js';

const PROXY = 'https://proxy.golang.org';

// Every registry client must handle these five situations the same way:
// found -> data, 404 -> exists:false, timeout / 429 / malformed -> NetworkError.
function failureCases(name, lookup, url) {
  test(`${name}: timeout throws NetworkError`, async () => {
    await assert.rejects(lookup({ [url]: 'timeout' }), (e) => e instanceof NetworkError && /timed out/.test(e.message));
  });
  test(`${name}: 429 throws NetworkError`, async () => {
    await assert.rejects(lookup({ [url]: { status: 429, body: 'slow down' } }), (e) => e instanceof NetworkError && e.status === 429);
  });
  test(`${name}: malformed JSON throws NetworkError`, async () => {
    await assert.rejects(lookup({ [url]: { status: 200, body: '{not json' } }), (e) => e instanceof NetworkError && /malformed/.test(e.message));
  });
  test(`${name}: 5xx throws NetworkError`, async () => {
    await assert.rejects(lookup({ [url]: { status: 503, body: '' } }), NetworkError);
  });
  test(`${name}: connection reset throws NetworkError`, async () => {
    await assert.rejects(lookup({ [url]: 'reset' }), NetworkError);
  });
}

test('name normalization', () => {
  assert.equal(normalizePypi('Typing_Extensions'), 'typing-extensions');
  assert.equal(normalizePypi('zope..interface'), 'zope-interface');
  assert.equal(npmRegistryPath('@types/node'), '@types%2Fnode');
  assert.equal(npmRegistryPath('lodash'), 'lodash');
  assert.equal(goCaseEncode('github.com/BurntSushi/toml'), 'github.com/!burnt!sushi/toml');
  assert.equal(normalizeCrate('Serde_JSON'), 'serde-json');
  assert.ok(isGoExempt('net/http'));
  assert.ok(isGoExempt('./internal/x'));
  assert.ok(!isGoExempt('github.com/a/b'));
});

// ---------- npm ----------
const npmLookup = (routes, name = 'lodash') => npm.lookup(name, { fetchImpl: mockFetch(routes) });

test('npm: found (recorded lodash fixture)', async () => {
  const r = await npmLookup({
    [`${NPM}/lodash/latest`]: { body: fixture('npm-lodash-latest.json') },
    [`${NPM_DL}/lodash`]: { body: fixture('npm-lodash-downloads.json') },
  });
  assert.equal(r.exists, true);
  assert.ok(r.weeklyDownloads > 1000000);
  assert.equal(r.installScripts, null);
  assert.equal(r.deprecated, null);
  assert.equal(r.firstPublished, null, 'popular packages skip the packument fetch');
});

test('npm: scoped names are encoded as @scope%2Fname', async () => {
  const calls = [];
  await npm.lookup('@types/node', {
    fetchImpl: mockFetch(
      { [`${NPM}/@types%2Fnode/latest`]: { body: fixture('npm-types-node-latest.json') }, [`${NPM_DL}/@types/node`]: { body: { downloads: 9e7 } } },
      calls,
    ),
  });
  assert.ok(calls.some((c) => c.url === `${NPM}/@types%2Fnode/latest`));
});

test('npm: install scripts and deprecation from recorded fixtures', async () => {
  const es = await npmLookup({ [`${NPM}/esbuild/latest`]: { body: fixture('npm-esbuild-latest.json') }, [`${NPM_DL}/esbuild`]: { body: { downloads: 9e7 } } }, 'esbuild');
  assert.equal(es.installScripts.postinstall, 'node install.js');
  const rq = await npmLookup({ [`${NPM}/request/latest`]: { body: fixture('npm-request-latest.json') }, [`${NPM_DL}/request`]: { body: { downloads: 9e6 } } }, 'request');
  assert.match(rq.deprecated, /deprecated/);
});

test('npm: first publish date fetched for unpopular packages', async () => {
  const r = await npmLookup(
    {
      [`${NPM}/is-number/latest`]: { body: { name: 'is-number', version: '7.0.0' } },
      [`${NPM_DL}/is-number`]: { body: { downloads: 50 } },
      [`${NPM}/is-number`]: { body: fixture('npm-is-number-full.json') },
    },
    'is-number',
  );
  assert.equal(r.firstPublished, '2014-09-22T01:58:51.592Z');
});

test('npm: 404 (recorded) means not found', async () => {
  const r = await npmLookup({ [`${NPM}/nope-zz9/latest`]: { status: 404, body: fixture('npm-404.json') }, [`${NPM}/nope-zz9`]: { status: 404, body: fixture('npm-404.json') } }, 'nope-zz9');
  assert.equal(r.exists, false);
});

test('npm: download API failure does not fail the lookup', async () => {
  const r = await npmLookup({ [`${NPM}/lodash/latest`]: { body: fixture('npm-lodash-latest.json') }, [`${NPM_DL}/lodash`]: 'timeout', [`${NPM}/lodash`]: 'timeout' });
  assert.equal(r.exists, true);
  assert.equal(r.weeklyDownloads, null);
});

test('npm: security placeholder detected', async () => {
  const r = await npmLookup({ [`${NPM}/evil/latest`]: { body: { name: 'evil', version: '0.0.1-security', description: 'security holding package' } }, [`${NPM_DL}/evil`]: { body: { downloads: 0 } } }, 'evil');
  assert.equal(r.securityHolding, true);
});

failureCases('npm', (routes) => npmLookup(routes), `${NPM}/lodash/latest`);

// ---------- PyPI ----------
const PYPI = 'https://pypi.org/pypi';
const pypiLookup = (routes, name = 'requests') => pypi.lookup(name, { fetchImpl: mockFetch(routes) });

test('pypi: found (recorded requests fixture), earliest upload as first publish', async () => {
  const r = await pypiLookup({ [`${PYPI}/requests/json`]: { body: fixture('pypi-requests.json') } });
  assert.equal(r.exists, true);
  assert.equal(r.yanked, null);
  assert.equal(r.firstPublished, '2012-01-22T05:08:17.091441Z');
});

test('pypi: names are PEP 503 normalized before lookup', async () => {
  const calls = [];
  await pypi.lookup('Typing_Extensions', { fetchImpl: mockFetch({ [`${PYPI}/typing-extensions/json`]: { body: { info: { version: '1' }, releases: {} } } }, calls) });
  assert.equal(calls[0].url, `${PYPI}/typing-extensions/json`);
});

test('pypi: fully yanked project', async () => {
  const r = await pypiLookup({ [`${PYPI}/requests/json`]: { body: { info: { version: '1.0', yanked: true }, releases: { '1.0': [{ upload_time_iso_8601: '2020-01-01T00:00:00Z', yanked: true }] } } } });
  assert.match(r.yanked, /every release is yanked/);
});

test('pypi: 404 (recorded)', async () => {
  const r = await pypiLookup({ [`${PYPI}/reqeusts/json`]: { status: 404, body: fixture('pypi-404.json') } }, 'reqeusts');
  assert.equal(r.exists, false);
});

failureCases('pypi', (routes) => pypiLookup(routes), `${PYPI}/requests/json`);

// ---------- crates.io ----------
const CRATES = 'https://crates.io/api/v1/crates';
const cratesLookup = (routes, name = 'serde') => crates.lookup(name, { fetchImpl: mockFetch(routes) });

test('crates: found (recorded serde fixture), sends a User-Agent', async () => {
  const calls = [];
  const r = await crates.lookup('serde', { fetchImpl: mockFetch({ [`${CRATES}/serde`]: { body: fixture('crates-serde.json') } }, calls) });
  assert.equal(r.exists, true);
  assert.equal(r.firstPublished, '2014-12-05T20:20:39.487502Z');
  assert.ok(r.weeklyDownloads > 1000);
  assert.match(calls[0].headers['User-Agent'], /^slopguard\//);
});

test('crates: 404 (recorded)', async () => {
  const r = await cratesLookup({ [`${CRATES}/serde-zz9`]: { status: 404, body: fixture('crates-404.json') } }, 'serde-zz9');
  assert.equal(r.exists, false);
});

failureCases('crates', (routes) => cratesLookup(routes), `${CRATES}/serde`);

// ---------- RubyGems ----------
const GEMS = 'https://rubygems.org/api/v1';
const gemLookup = (routes, name = 'rails') => rubygems.lookup(name, { fetchImpl: mockFetch(routes) });

test('rubygems: found (recorded rails fixtures), oldest version as first publish', async () => {
  const r = await gemLookup({
    [`${GEMS}/gems/rails.json`]: { body: fixture('rubygems-rails.json') },
    [`${GEMS}/versions/rails.json`]: { body: fixture('rubygems-rails-versions.json') },
  });
  assert.equal(r.exists, true);
  assert.equal(r.firstPublished, '2009-07-25T18:01:56.000Z');
});

test('rubygems: 404 (recorded)', async () => {
  const r = await gemLookup({ [`${GEMS}/gems/railz.json`]: { status: 404, body: fixture('rubygems-404.txt') } }, 'railz');
  assert.equal(r.exists, false);
});

failureCases('rubygems', (routes) => gemLookup(routes), `${GEMS}/gems/rails.json`);

// ---------- Go ----------
const TOML = 'github.com/!burnt!sushi/toml';
const goRoutes = () => ({
  [`${PROXY}/${TOML}/@latest`]: { body: fixture('go-toml-latest.json') },
  [`${PROXY}/${TOML}/@v/list`]: { body: fixture('go-toml-list.txt') },
  [`${PROXY}/${TOML}/@v/v0.1.0.info`]: { body: fixture('go-toml-v0.1.0-info.json') },
  [`${PROXY}/${TOML}/@v/v1.6.0.mod`]: { body: fixture('go-toml-mod.txt') },
});
const goLookup = (routes, path = 'github.com/BurntSushi/toml') => go.lookup(path, { fetchImpl: mockFetch(routes), goProxy: PROXY });

test('go: found (recorded fixtures), case-encoded path, oldest tag as first publish', async () => {
  const r = await goLookup(goRoutes());
  assert.equal(r.exists, true);
  assert.equal(r.module, 'github.com/BurntSushi/toml');
  assert.equal(r.firstPublished, '2014-07-17T22:42:52Z');
  assert.equal(r.deprecated, null);
});

test('go: package path inside a module resolves to the module', async () => {
  const r = await goLookup(goRoutes(), 'github.com/BurntSushi/toml/internal');
  assert.equal(r.exists, true);
  assert.equal(r.module, 'github.com/BurntSushi/toml');
});

test('go: deprecated module comment', async () => {
  const routes = goRoutes();
  routes[`${PROXY}/${TOML}/@v/v1.6.0.mod`] = { body: '// Deprecated: use example.com/new instead\nmodule github.com/BurntSushi/toml\n' };
  const r = await goLookup(routes);
  assert.match(r.deprecated, /use example.com\/new/);
});

test('go: 404 (recorded) on every prefix means not found', async () => {
  const r = await goLookup({}, 'github.com/zz9-nope-org/zz9-nope');
  assert.equal(r.exists, false);
});

test('go: GOPROXY and GOPRIVATE handling', () => {
  assert.equal(go.proxyBase({ GOPROXY: 'https://goproxy.io,direct' }), 'https://goproxy.io');
  assert.equal(go.proxyBase({ GOPROXY: 'off' }), 'https://proxy.golang.org');
  assert.ok(go.isPrivate('git.corp.com/team/lib', { GOPRIVATE: '*.corp.com' }));
  assert.ok(go.isPrivate('github.com/acme/secret', { GOPRIVATE: 'github.com/acme' }));
  assert.ok(!go.isPrivate('github.com/other/x', { GOPRIVATE: 'github.com/acme' }));
});

failureCases('go', (routes) => goLookup(routes), `${PROXY}/${TOML}/@latest`);
