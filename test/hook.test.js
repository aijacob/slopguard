import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCache } from '../src/cache.js';
import { runHook } from '../src/hook.js';
import { FIXTURES, mockFetch, npmRoutes, ROOT, tempDir } from './helpers.js';

const HOOK = join(ROOT, 'hooks', 'pretooluse.mjs');
const NOW = Date.parse('2026-12-11T00:00:00Z');

// The exact PreToolUse output schema documented at
// https://code.claude.com/docs/en/hooks (decision control).
function assertSchema(out, decision) {
  assert.deepEqual(Object.keys(out).filter((k) => k !== 'systemMessage'), ['hookSpecificOutput']);
  const h = out.hookSpecificOutput;
  const allowed = new Set(['hookEventName', 'permissionDecision', 'permissionDecisionReason', 'additionalContext']);
  for (const k of Object.keys(h)) assert.ok(allowed.has(k), `unexpected key ${k}`);
  assert.equal(h.hookEventName, 'PreToolUse');
  assert.equal(h.permissionDecision, decision);
  assert.equal(typeof h.permissionDecisionReason, 'string');
  assert.ok(h.permissionDecisionReason.length > 0);
  if (out.systemMessage !== undefined) assert.equal(typeof out.systemMessage, 'string');
}

function loadFixture(name, cwd) {
  const input = JSON.parse(readFileSync(join(FIXTURES, 'hook', name), 'utf8'));
  input.cwd = cwd;
  if (input.tool_input.file_path) input.tool_input.file_path = join(cwd, 'package.json');
  return input;
}

function seededCache() {
  const root = tempDir();
  const cache = createCache({ root });
  const old = '2015-01-01T00:00:00Z';
  cache.set('npm', 'lodash', { ecosystem: 'npm', name: 'lodash', exists: true, weeklyDownloads: 60000000, firstPublished: old, latestVersion: '4.17.21' });
  cache.set('npm', 'esbuild', { ecosystem: 'npm', name: 'esbuild', exists: true, weeklyDownloads: 90000000, firstPublished: old, latestVersion: '0.28.2', installScripts: { postinstall: 'node install.js' } });
  cache.set('pypi', 'requests', { ecosystem: 'pypi', name: 'requests', exists: true, firstPublished: old });
  cache.set('pypi', 'fastapi-turbo-middleware-zz9', { ecosystem: 'pypi', name: 'fastapi-turbo-middleware-zz9', exists: false });
  cache.set('npm', 'react-codeshift-zz9', { ecosystem: 'npm', name: 'react-codeshift-zz9', exists: false });
  return root;
}

function project() {
  const dir = tempDir();
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'demo', dependencies: { lodash: '^4.17.21' } }, null, 2));
  mkdirSync(join(dir, 'web'));
  return dir;
}

// Runs the real hook script as Claude Code would: JSON on stdin, JSON on stdout.
function spawnHook(stdin, env = {}) {
  const r = spawnSync(process.execPath, [HOOK], {
    input: stdin,
    encoding: 'utf8',
    env: { ...process.env, SLOPGUARD_CACHE_DIR: env.cache || tempDir(), SLOPGUARD_CONFIG: '', ...env.extra },
    timeout: 20000,
  });
  return { code: r.status, stdout: r.stdout.trim(), stderr: r.stderr.trim(), json: r.stdout.trim() ? JSON.parse(r.stdout) : null };
}

test('hook script: allow fixture prints nothing and exits 0', () => {
  const cache = seededCache();
  const r = spawnHook(JSON.stringify(loadFixture('allow.json', project())), { cache });
  assert.equal(r.code, 0);
  assert.equal(r.stdout, '');
});

test('hook script: ask fixture (install script) matches the documented schema', () => {
  const cache = seededCache();
  const r = spawnHook(JSON.stringify(loadFixture('ask.json', project())), { cache });
  assert.equal(r.code, 0);
  assertSchema(r.json, 'ask');
  assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /esbuild@0\.28\.2 runs code at install time \(postinstall: node install\.js\)/);
});

test('hook script: deny fixture (hallucinated PyPI package) matches the documented schema', () => {
  const cache = seededCache();
  const r = spawnHook(JSON.stringify(loadFixture('deny.json', project())), { cache });
  assert.equal(r.code, 0);
  assertSchema(r.json, 'deny');
  assert.equal(
    r.json.hookSpecificOutput.permissionDecisionReason,
    'slopguard: fastapi-turbo-middleware-zz9 does not exist on PyPI. It is likely hallucinated. Do not create it or substitute a similar name; ask the user.',
  );
});

test('hook script: Edit adding a hallucinated dependency to package.json is denied', () => {
  const cache = seededCache();
  const r = spawnHook(JSON.stringify(loadFixture('edit-deny.json', project())), { cache });
  assertSchema(r.json, 'deny');
  assert.match(r.json.hookSpecificOutput.permissionDecisionReason, /react-codeshift-zz9 does not exist on npm/);
});

test('hook script: unrelated tools and commands are ignored', () => {
  assert.equal(spawnHook(JSON.stringify(loadFixture('unrelated.json', project()))).stdout, '');
  const ls = { tool_name: 'Bash', cwd: '/tmp', tool_input: { command: 'ls -la' } };
  assert.equal(spawnHook(JSON.stringify(ls)).stdout, '');
  assert.equal(spawnHook('').stdout, '');
});

test('hook script: internal error allows with a one-line warning, never crashes', () => {
  const r = spawnHook('{ this is not json');
  assert.equal(r.code, 0);
  assert.deepEqual(Object.keys(r.json), ['systemMessage']);
  assert.match(r.json.systemMessage, /^slopguard: internal error, not blocking/);
  assert.equal(r.json.systemMessage.includes('\n'), false);
});

test('hook script: SLOPGUARD_DISABLE=1 turns it off', () => {
  const r = spawnHook(JSON.stringify(loadFixture('deny.json', project())), { cache: seededCache(), extra: { SLOPGUARD_DISABLE: '1' } });
  assert.equal(r.stdout, '');
});

test('runHook: fail-open on network failure surfaces a warning but no decision', async () => {
  const dir = project();
  const out = await runHook(
    { tool_name: 'Bash', cwd: dir, tool_input: { command: 'npm i lodash' } },
    { fetchImpl: mockFetch({ 'https://registry.npmjs.org/lodash/latest': 'timeout' }), cache: createCache({ disabled: true }), env: {}, now: NOW },
  );
  assert.deepEqual(Object.keys(out), ['systemMessage']);
  assert.match(out.systemMessage, /could not verify npm:lodash/);
});

test('runHook: fail-closed turns a network failure into ask', async () => {
  const dir = project();
  writeFileSync(join(dir, '.slopguard.json'), JSON.stringify({ failClosed: true }));
  const out = await runHook(
    { tool_name: 'Bash', cwd: dir, tool_input: { command: 'npm i lodash' } },
    { fetchImpl: mockFetch({ 'https://registry.npmjs.org/lodash/latest': 'timeout' }), cache: createCache({ disabled: true }), env: {}, now: NOW },
  );
  assertSchema(out, 'ask');
});

test('runHook: npx of a locally installed binary is not checked', async () => {
  const dir = project();
  mkdirSync(join(dir, 'node_modules', '.bin'), { recursive: true });
  writeFileSync(join(dir, 'node_modules', '.bin', 'tsc'), '');
  const calls = [];
  const out = await runHook({ tool_name: 'Bash', cwd: dir, tool_input: { command: 'npx tsc --noEmit' } }, { fetchImpl: mockFetch({}, calls), cache: createCache({ disabled: true }), env: {} });
  assert.equal(out, null);
  assert.equal(calls.length, 0);
});

test('runHook: Write of a new requirements file checks every listed package', async () => {
  const dir = project();
  const out = await runHook(
    { tool_name: 'Write', cwd: dir, tool_input: { file_path: join(dir, 'requirements.txt'), content: 'lodash-but-python-zz9==1.0\n' } },
    { fetchImpl: mockFetch({ 'https://pypi.org/pypi/lodash-but-python-zz9/json': { status: 404, body: '{"message": "Not Found"}' } }), cache: createCache({ disabled: true }), env: {} },
  );
  assertSchema(out, 'deny');
});

test('runHook: editing an existing dependency version is not re-checked', async () => {
  const dir = project();
  const calls = [];
  const out = await runHook(
    { tool_name: 'Edit', cwd: dir, tool_input: { file_path: join(dir, 'package.json'), old_string: '^4.17.21', new_string: '^4.17.22' } },
    { fetchImpl: mockFetch({}, calls), cache: createCache({ disabled: true }), env: {} },
  );
  assert.equal(out, null);
  assert.equal(calls.length, 0);
});

test('runHook: bare npm install checks package.json changes against git HEAD', async () => {
  const dir = project();
  const git = (...a) => spawnSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  git('init', '-q');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'add', '.');
  git('-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'init');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { lodash: '^4.17.21', 'brand-new-pkg': '^1' } }, null, 2));
  const calls = [];
  const out = await runHook(
    { tool_name: 'Bash', cwd: dir, tool_input: { command: 'npm install' } },
    { fetchImpl: mockFetch(npmRoutes({ now: NOW }), calls), cache: createCache({ disabled: true }), env: {}, now: NOW },
  );
  assertSchema(out, 'ask');
  assert.ok(!calls.some((c) => c.url.includes('/lodash')), 'unchanged dependency is not re-checked');
});
