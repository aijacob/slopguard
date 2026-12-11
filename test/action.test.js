import assert from 'node:assert/strict';
import { test } from 'node:test';
import { annotations, escapeData, markdown, MARKER, upsertComment } from '../action/run.mjs';

const outcome = {
  decision: 'deny',
  warnings: [],
  results: [
    { decision: 'allow', target: { ecosystem: 'npm', name: 'lodash', file: 'package.json', line: 3 }, reasons: [] },
    {
      decision: 'deny',
      target: { ecosystem: 'npm', name: 'ghost-zz9', file: 'package.json', line: 4, occurrences: [{ file: 'package.json', line: 4 }, { file: 'web/package.json', line: 9 }] },
      reasons: [{ level: 'deny', code: 'not-found', message: 'slopguard: ghost-zz9 does not exist on npm.' }],
    },
    {
      decision: 'ask',
      target: { ecosystem: 'pypi', name: 'new|pkg', file: 'requirements.txt', line: 1 },
      reasons: [{ level: 'ask', code: 'new-package', message: 'new|pkg was first published 3 days ago.' }],
    },
  ],
};

test('annotations: one per occurrence, with file and line', () => {
  const lines = annotations(outcome);
  assert.equal(lines.length, 3);
  assert.match(lines[0], /^::error file=package\.json,line=4,title=slopguard%3A npm%3Aghost-zz9::/);
  assert.match(lines[1], /^::error file=web\/package\.json,line=9,/);
  assert.match(lines[2], /^::warning file=requirements\.txt,line=1,/);
});

test('workflow command data is escaped', () => {
  assert.equal(escapeData('50%\nnext'), '50%25%0Anext');
});

test('markdown summary carries the marker and a table row per finding', () => {
  const md = markdown(outcome, { base: 'abcdef1234567890', failOn: 'deny' });
  assert.ok(md.startsWith(MARKER));
  assert.match(md, /1 denied, 1 need a human look/);
  assert.match(md, /\| \*\*deny\*\* \| `npm:ghost-zz9` \|/);
  assert.match(md, /new\\\|pkg/);
  const clean = markdown({ ...outcome, results: [outcome.results[0]] }, { base: 'abc', failOn: 'deny' });
  assert.match(clean, /Nothing to flag/);
});

function fakeGitHub(existing) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url, method: init.method, body: init.body && JSON.parse(init.body) });
    if (init.method === 'GET') return { ok: true, status: 200, json: async () => existing, text: async () => '' };
    return { ok: true, status: 200, json: async () => ({ id: 99 }), text: async () => '' };
  };
  process.env.SLOPGUARD_TOKEN = 'test-token';
  return calls;
}

test('comment: updates the existing slopguard comment instead of posting a new one', async () => {
  const realFetch = globalThis.fetch;
  try {
    const calls = fakeGitHub([{ id: 1, body: 'unrelated' }, { id: 42, body: `${MARKER}\nold report` }]);
    await upsertComment('aijacob/demo', 7, 'new body', { hasFindings: true });
    assert.deepEqual(calls.map((c) => c.method), ['GET', 'PATCH']);
    assert.match(calls[1].url, /\/repos\/aijacob\/demo\/issues\/comments\/42$/);
    assert.equal(calls[1].body.body, 'new body');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('comment: posts once when there are findings, stays silent on a clean first run', async () => {
  const realFetch = globalThis.fetch;
  try {
    let calls = fakeGitHub([]);
    await upsertComment('aijacob/demo', 7, 'body', { hasFindings: true });
    assert.deepEqual(calls.map((c) => c.method), ['GET', 'POST']);
    calls = fakeGitHub([]);
    await upsertComment('aijacob/demo', 7, 'body', { hasFindings: false });
    assert.deepEqual(calls.map((c) => c.method), ['GET']);
  } finally {
    globalThis.fetch = realFetch;
  }
});
