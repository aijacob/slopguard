import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildIndex, damerauLevenshtein, findTyposquat, isTopPackage, loadIndex } from '../src/typosquat.js';

test('Damerau-Levenshtein distance', () => {
  assert.equal(damerauLevenshtein('lodash', 'lodash'), 0);
  assert.equal(damerauLevenshtein('lodash', 'lodahs'), 1); // transposition
  assert.equal(damerauLevenshtein('express', 'expresss'), 1);
  assert.equal(damerauLevenshtein('requests', 'reqeusts'), 1);
  assert.equal(damerauLevenshtein('kitten', 'sitting'), 3);
  assert.equal(damerauLevenshtein('abcdef', 'uvwxyz', 2), 3, 'early exit reports max+1');
});

const TRUE_POSITIVES = [
  ['npm', 'lodahs', 'lodash'],
  ['npm', 'expresss', 'express'],
  ['npm', 'axois', 'axios'],
  ['npm', 'reactt', 'react'],
  ['npm', '@type/node', '@types/node'],
  ['npm', 'lodash-js', 'lodash'],
  ['npm', 'cross-env-js', 'cross-env'],
  ['npm', 'lodash_merge', 'lodash.merge'],
  ['pypi', 'reqeusts', 'requests'],
  ['pypi', 'python-requests', 'requests'],
  ['pypi', 'numpyy', 'numpy'],
  ['pypi', 'djnago', 'django'],
  ['pypi', 'dateutil-python', 'python-dateutil'],
  ['crates', 'serde_jsno', 'serde_json'],
  ['crates', 'tokioo', 'tokio'],
  ['rubygems', 'nokogirl', 'nokogiri'],
];

for (const [eco, name, target] of TRUE_POSITIVES) {
  test(`typosquat flagged: ${eco}:${name} -> ${target}`, () => {
    const hit = findTyposquat(eco, name);
    assert.ok(hit, `${name} should be flagged`);
    assert.equal(hit.target, target);
  });
}

// Real, popular packages must never be flagged. Every one of these is in the
// bundled top lists, which is what protects them.
const POPULAR = {
  npm: ['react', 'react-dom', 'express', 'lodash', 'axios', 'next', 'vue', 'svelte', 'zod', 'typescript', 'eslint', 'prettier', 'vite', 'webpack', 'jest', 'vitest', 'chalk', 'commander', 'debug', 'semver', '@types/node', '@babel/core', 'preact', 'esbuild', 'rollup', 'dotenv', 'uuid', 'moment', 'dayjs', 'date-fns', 'tslib', 'rxjs', 'yargs', 'glob', 'minimatch', 'cross-env', 'nodemon', 'mongoose', 'redis', 'pg'],
  pypi: ['requests', 'numpy', 'pandas', 'django', 'flask', 'fastapi', 'pydantic', 'httpx', 'boto3', 'urllib3', 'certifi', 'idna', 'setuptools', 'pip', 'wheel', 'pytest', 'black', 'ruff', 'mypy', 'scipy', 'matplotlib', 'pillow', 'sqlalchemy', 'jinja2', 'click', 'rich', 'typer', 'uvicorn', 'gunicorn', 'celery', 'redis', 'python-dateutil', 'pyyaml', 'packaging', 'typing-extensions', 'six', 'attrs', 'aiohttp', 'torch', 'transformers'],
  crates: ['serde', 'serde_json', 'tokio', 'rand', 'syn', 'quote', 'proc-macro2', 'anyhow', 'thiserror', 'clap', 'regex', 'log', 'libc', 'bitflags', 'itertools', 'futures', 'reqwest', 'hyper', 'chrono', 'once_cell'],
  rubygems: ['rails', 'rake', 'bundler', 'nokogiri', 'rack', 'activesupport', 'i18n', 'json', 'minitest', 'thor', 'rspec-core', 'puma', 'faraday', 'tzinfo', 'concurrent-ruby'],
};

for (const [eco, list] of Object.entries(POPULAR)) {
  test(`no false positives for ${list.length} popular ${eco} packages`, () => {
    for (const name of list) {
      assert.ok(isTopPackage(eco, name), `${eco}:${name} should be in the bundled top list`);
      assert.equal(findTyposquat(eco, name), null, `${eco}:${name} must not be flagged`);
    }
  });
}

test('short names (under 5 chars) skip the edit-distance check', () => {
  const idx = buildIndex('npm', ['react', 'vue']);
  assert.equal(findTyposquat('npm', 'vuu', idx), null);
  assert.ok(findTyposquat('npm', 'reactt', idx));
});

test('PyPI separator variants are the same project, not a squat', () => {
  assert.equal(findTyposquat('pypi', 'typing_extensions'), null);
  assert.equal(findTyposquat('pypi', 'Typing.Extensions'), null);
});

test('crates.io treats - and _ as equal', () => {
  assert.equal(findTyposquat('crates', 'serde-json'), null);
});

test('no list means no typosquat check (Go)', () => {
  assert.equal(loadIndex('go'), null);
  assert.equal(findTyposquat('go', 'github.com/spf13/cobraa'), null);
});
