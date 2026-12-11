// Opt-in tests against the real registries: SLOPGUARD_LIVE=1 npm run test:live
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createCache } from '../src/cache.js';
import { checkTargets } from '../src/checks.js';
import { DEFAULTS } from '../src/config.js';
import { lookup } from '../src/registries/index.js';

const live = process.env.SLOPGUARD_LIVE === '1';
const opts = { skip: !live && 'set SLOPGUARD_LIVE=1 to hit the real registries', timeout: 60000 };
const MISSING = 'slopguard-live-check-does-not-exist-7f3a9c';

const FOUND = [
  ['npm', 'lodash'],
  ['npm', '@types/node'],
  ['pypi', 'requests'],
  ['pypi', 'Typing_Extensions'],
  ['crates', 'serde'],
  ['rubygems', 'rails'],
  ['go', 'github.com/BurntSushi/toml'],
  ['go', 'golang.org/x/tools/gopls'],
];

for (const [eco, name] of FOUND) {
  test(`live: ${eco}:${name} exists`, opts, async () => {
    const r = await lookup(eco, name, {});
    assert.equal(r.exists, true);
  });
}

for (const eco of ['npm', 'pypi', 'crates', 'rubygems']) {
  test(`live: ${eco}:${MISSING} does not exist`, opts, async () => {
    const r = await lookup(eco, MISSING, {});
    assert.equal(r.exists, false);
  });
}

test('live: go module that does not exist', opts, async () => {
  const r = await lookup('go', `github.com/${MISSING}/${MISSING}`, {});
  assert.equal(r.exists, false);
});

test('live: npm install script and deprecation are reported', opts, async () => {
  const esbuild = await lookup('npm', 'esbuild', {});
  assert.ok(esbuild.installScripts && esbuild.installScripts.postinstall);
  const request = await lookup('npm', 'request', {});
  assert.ok(request.deprecated);
});

test('live: full check end to end', opts, async () => {
  const out = await checkTargets(
    [
      { ecosystem: 'npm', name: 'lodash' },
      { ecosystem: 'pypi', name: MISSING },
    ],
    { config: { ...DEFAULTS }, cache: createCache({ disabled: true }) },
  );
  assert.equal(out.decision, 'deny');
  assert.equal(out.warnings.length, 0);
});
