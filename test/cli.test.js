import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { createCache } from '../src/cache.js';
import { main, parseCheckArg } from '../src/cli.js';
import { FIXTURES, ROOT, tempDir } from './helpers.js';

const BIN = join(ROOT, 'bin', 'slopguard.js');
const OLD = '2015-01-01T00:00:00Z';

function seed() {
  const root = tempDir();
  const c = createCache({ root });
  const ok = (eco, name, extra = {}) => c.set(eco, name.toLowerCase(), { ecosystem: eco, name, exists: true, firstPublished: OLD, weeklyDownloads: eco === 'npm' ? 1e6 : null, ...extra });
  ok('npm', 'lodash');
  ok('npm', 'express');
  ok('npm', 'esbuild', { installScripts: { postinstall: 'node install.js' }, latestVersion: '0.28.2' });
  ok('pypi', 'requests');
  ok('pypi', 'httpx');
  ok('pypi', 'rich');
  c.set('npm', 'ghost-pkg-zz9', { exists: false });
  c.set('pypi', 'fastapi-turbo-zz9', { exists: false });
  return root;
}

function run(args, { cwd = ROOT, cache = seed() } = {}) {
  const r = spawnSync(process.execPath, [BIN, ...args], { cwd, encoding: 'utf8', env: { ...process.env, SLOPGUARD_CACHE_DIR: cache }, timeout: 30000 });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

test('check: exit 0 when clean', () => {
  const r = run(['check', 'npm:lodash', 'pypi:requests']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /2 packages checked: 0 deny, 0 ask, 2 ok/);
});

test('check: exit 3 for ask-only findings', () => {
  assert.equal(run(['check', 'npm:esbuild']).code, 3);
});

test('check: exit 1 for deny findings, with --json output', () => {
  const r = run(['check', 'npm:lodash', 'npm:ghost-pkg-zz9', '--json']);
  assert.equal(r.code, 1);
  const json = JSON.parse(r.out);
  assert.equal(json.decision, 'deny');
  assert.equal(json.results.find((x) => x.name === 'ghost-pkg-zz9').reasons[0].code, 'not-found');
});

test('scan skips test fixture directories', () => {
  const dir = tempDir();
  mkdirSync(join(dir, 'test', 'fixtures'), { recursive: true });
  writeFileSync(join(dir, 'test', 'fixtures', 'requirements.txt'), 'fastapi-turbo-zz9\n');
  writeFileSync(join(dir, 'requirements.txt'), 'requests\n');
  const json = JSON.parse(run(['scan', dir, '--json']).out);
  assert.deepEqual(json.results.map((x) => x.name), ['requests']);
});

test('unverified packages are reported as skip, never ok', async () => {
  const { textReport } = await import('../src/report.js');
  const text = textReport({ results: [{ decision: 'allow', skipped: 'unverified (network), fail-open', target: { ecosystem: 'npm', name: 'x' }, reasons: [] }] }, { verbose: true });
  assert.match(text, /^skip npm:x \(unverified/);
  assert.match(text, /0 ok, 1 skipped/);
});

test('usage errors exit 2', () => {
  assert.equal(run(['check']).code, 2);
  assert.equal(run(['check', 'lodash']).code, 2);
  assert.equal(run(['check', 'maven:junit']).code, 2);
  assert.equal(run(['frobnicate']).code, 2);
  assert.equal(run(['diff']).code, 2);
  assert.equal(run([]).code, 2);
});

test('--help and --version', () => {
  assert.match(run(['--help']).out, /slopguard check <eco>:<name>/);
  const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  assert.equal(run(['--version']).out.trim(), pkg.version);
});

test('parseCheckArg accepts aliases and strips versions', () => {
  assert.deepEqual(parseCheckArg('pip:Requests==2.0'), { ecosystem: 'pypi', name: 'Requests', via: 'cli' });
  assert.deepEqual(parseCheckArg('cargo:serde@1'), { ecosystem: 'crates', name: 'serde', via: 'cli' });
  assert.equal(parseCheckArg('npm:@types/node@20').name, '@types/node');
});

test('scan: finds every manifest in a sample Python project', () => {
  const dir = tempDir();
  cpSync(join(FIXTURES, 'projects', 'python'), dir, { recursive: true });
  const r = run(['scan', dir, '--json']);
  const json = JSON.parse(r.out);
  const names = json.results.flatMap((x) => x.occurrences.map((o) => `${x.name}@${o.file}`)).sort();
  assert.ok(names.includes('requests@requirements.txt'));
  assert.ok(names.includes('httpx@pyproject.toml'));
  assert.ok(names.includes('fastapi-turbo-zz9@requirements-dev.txt'));
  assert.equal(r.code, 1);
  const deny = json.results.find((x) => x.name === 'fastapi-turbo-zz9');
  assert.equal(deny.line, 2);
});

test('diff: only dependencies added since the base ref', () => {
  const dir = tempDir();
  const git = (...a) => spawnSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { encoding: 'utf8' });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { lodash: '^4' } }, null, 2));
  git('init', '-q', '-b', 'main');
  git('add', '.');
  git('commit', '-qm', 'base');
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { lodash: '^4', express: '^4', 'ghost-pkg-zz9': '1' } }, null, 2));
  mkdirSync(join(dir, 'py'));
  writeFileSync(join(dir, 'py', 'requirements.txt'), 'requests\n');
  const r = run(['diff', '--base', 'main', dir, '--json']);
  const json = JSON.parse(r.out);
  assert.deepEqual(json.results.map((x) => x.name).sort(), ['express', 'ghost-pkg-zz9', 'requests']);
  assert.equal(r.code, 1);
  assert.equal(json.results.find((x) => x.name === 'ghost-pkg-zz9').line, 5);
  assert.equal(run(['diff', '--base', 'no-such-ref', dir]).code, 2);
});

test('init: idempotent for every agent', () => {
  const dir = tempDir();
  const first = run(['init', '--all', '--dir', dir], { cwd: dir });
  assert.equal(first.code, 0, first.err);
  assert.match(first.out, /created .*settings\.json/);
  const files = ['.claude/settings.json', '.claude/skills/slopguard/SKILL.md', 'AGENTS.md', '.cursor/rules/slopguard.mdc'];
  const snapshot = files.map((f) => readFileSync(join(dir, f), 'utf8'));
  const second = run(['init', '--all', '--dir', dir], { cwd: dir });
  assert.equal(second.code, 0);
  assert.doesNotMatch(second.out, /created|updated/);
  assert.deepEqual(files.map((f) => readFileSync(join(dir, f), 'utf8')), snapshot);
  const settings = JSON.parse(snapshot[0]);
  assert.equal(settings.hooks.PreToolUse.length, 1);
  assert.match(settings.hooks.PreToolUse[0].hooks[0].command, /pretooluse\.mjs/);
  assert.equal((snapshot[2].match(/slopguard:start/g) || []).length, 1);
  assert.doesNotMatch(snapshot[1], /CLAUDE_PLUGIN_ROOT/);
});

test('init: keeps existing settings and AGENTS.md content', () => {
  const dir = tempDir();
  mkdirSync(join(dir, '.claude'));
  writeFileSync(join(dir, '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash(npm test)'] }, hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo other' }] }] } }));
  writeFileSync(join(dir, 'AGENTS.md'), '# My rules\n\nBe nice.\n');
  run(['init', '--claude', '--codex', '--dir', dir], { cwd: dir });
  const settings = JSON.parse(readFileSync(join(dir, '.claude', 'settings.json'), 'utf8'));
  assert.deepEqual(settings.permissions, { allow: ['Bash(npm test)'] });
  assert.equal(settings.hooks.PreToolUse.length, 2);
  const agents = readFileSync(join(dir, 'AGENTS.md'), 'utf8');
  assert.match(agents, /^# My rules\n\nBe nice\.\n\n<!-- slopguard:start -->/);
});

test('main() is usable in-process', async () => {
  const lines = [];
  const code = await main(['--version'], { out: (s) => lines.push(s), err: () => {} });
  assert.equal(code, 0);
  assert.equal(lines.length, 1);
});
