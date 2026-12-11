import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { cacheRoot, createCache, FOUND_TTL_MS, NOT_FOUND_TTL_MS } from '../src/cache.js';
import { tempDir } from './helpers.js';

test('found results live 24h, not-found results 1h', () => {
  let now = 1_000_000;
  const cache = createCache({ root: tempDir(), now: () => now });
  cache.set('npm', 'lodash', { exists: true });
  cache.set('npm', 'ghost', { exists: false });
  assert.deepEqual(cache.get('npm', 'lodash'), { exists: true });
  assert.deepEqual(cache.get('npm', 'ghost'), { exists: false });

  now += NOT_FOUND_TTL_MS + 1;
  assert.deepEqual(cache.get('npm', 'lodash'), { exists: true });
  assert.equal(cache.get('npm', 'ghost'), null, 'not-found expires after 1h');

  now += FOUND_TTL_MS;
  assert.equal(cache.get('npm', 'lodash'), null, 'found expires after 24h');
});

test('ecosystems do not collide', () => {
  const cache = createCache({ root: tempDir() });
  cache.set('npm', 'requests', { exists: false });
  cache.set('pypi', 'requests', { exists: true });
  assert.equal(cache.get('npm', 'requests').exists, false);
  assert.equal(cache.get('pypi', 'requests').exists, true);
});

test('corrupt entries and unwritable roots are ignored', () => {
  const cache = createCache({ root: join(tempDir(), 'file-not-dir', '\0bad') });
  cache.set('npm', 'x', { exists: true });
  assert.equal(cache.get('npm', 'x'), null);
});

test('clear removes entries', () => {
  const cache = createCache({ root: tempDir() });
  cache.set('npm', 'x', { exists: true });
  cache.clear();
  assert.equal(cache.get('npm', 'x'), null);
});

test('OS cache directory per platform', () => {
  assert.equal(cacheRoot({ LOCALAPPDATA: 'C:\\Users\\a\\AppData\\Local' }, 'win32'), join('C:\\Users\\a\\AppData\\Local', 'slopguard'));
  assert.match(cacheRoot({}, 'darwin'), /Library[\\/]Caches[\\/]slopguard$/);
  assert.equal(cacheRoot({ XDG_CACHE_HOME: '/xdg' }, 'linux'), join('/xdg', 'slopguard'));
  assert.match(cacheRoot({}, 'linux'), /\.cache[\\/]slopguard$/);
  assert.equal(cacheRoot({ SLOPGUARD_CACHE_DIR: '/custom' }, 'linux'), '/custom');
});
