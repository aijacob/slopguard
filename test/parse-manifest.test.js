import assert from 'node:assert/strict';
import { test } from 'node:test';
import { diffManifest, findLine, manifestKind, parseManifest } from '../src/parse-manifest.js';
import { parseToml } from '../src/toml.js';

const names = (r) => r.deps.map((d) => `${d.ecosystem}:${d.name}`).sort();
const added = (file, a, b) => diffManifest(file, a, b).added.map((d) => d.name).sort();

test('manifestKind recognizes manifests, requirements and lockfiles', () => {
  assert.equal(manifestKind('/x/package.json'), 'package.json');
  assert.equal(manifestKind('C:\\x\\requirements-dev.txt'), 'requirements.txt');
  assert.equal(manifestKind('requirements.in'), 'requirements.txt');
  assert.equal(manifestKind('Cargo.lock'), 'Cargo.lock');
  assert.equal(manifestKind('README.md'), null);
});

test('package.json: all dependency fields, skips non-registry, resolves aliases', () => {
  const pkg = JSON.stringify({
    dependencies: { lodash: '^4', local: 'file:../local', gh: 'github:a/b', short: 'user/repo', ws: 'workspace:*', alias: 'npm:real-pkg@^2' },
    devDependencies: { '@types/node': '^20' },
    optionalDependencies: { fsevents: '*' },
    peerDependencies: { react: '>=18' },
  });
  const r = parseManifest('package.json', pkg);
  assert.deepEqual(names(r), ['npm:@types/node', 'npm:fsevents', 'npm:lodash', 'npm:react', 'npm:real-pkg']);
  assert.equal(r.skipped.length, 4);
});

test('package.json diff: only newly added dependencies', () => {
  const a = JSON.stringify({ dependencies: { lodash: '^4' } }, null, 2);
  const b = JSON.stringify({ dependencies: { lodash: '^4.17', express: '^4' }, devDependencies: { vitest: '^1' } }, null, 2);
  assert.deepEqual(added('package.json', a, b), ['express', 'vitest']);
  assert.deepEqual(added('package.json', b, b), []);
  assert.deepEqual(added('package.json', null, a), ['lodash']);
  const d = diffManifest('package.json', a, b).added.find((x) => x.name === 'express');
  assert.equal(d.line, 4);
});

test('package.json diff tolerates invalid JSON mid-edit', () => {
  const r = diffManifest('package.json', '{}', '{ "dependencies": { "x": ');
  assert.deepEqual(r.added, []);
  assert.equal(r.error, 'invalid JSON');
});

test('requirements.txt: specs, extras, markers, includes, options', () => {
  const text = [
    '# comment',
    'requests>=2.31  # inline comment',
    'Django==4.2.*',
    'uvicorn[standard]',
    "pywin32; sys_platform == 'win32'",
    '-r base.txt',
    '--requirement other.txt',
    '-e ./local',
    '--index-url https://pypi.org/simple',
    'git+https://github.com/a/b.git',
    'flask \\',
    '  >=3.0',
    'numpy --hash=sha256:abc',
  ].join('\n');
  const r = parseManifest('requirements.txt', text);
  assert.deepEqual(names(r), ['pypi:Django', 'pypi:flask', 'pypi:numpy', 'pypi:pywin32', 'pypi:requests', 'pypi:uvicorn']);
  assert.deepEqual(r.includes, ['base.txt', 'other.txt']);
});

test('requirements diff', () => {
  assert.deepEqual(added('requirements.txt', 'requests\n', 'requests\nhttpx==0.27\n'), ['httpx']);
  assert.deepEqual(added('requirements.txt', 'Requests\n', 'requests>=2\n'), []);
});

test('pyproject.toml: PEP 621, optional deps, dependency groups, poetry, uv sources', () => {
  const text = `
[project]
name = "demo"
dependencies = [
  "httpx>=0.27",  # comment
  "rich",
]

[project.optional-dependencies]
docs = ["mkdocs-material"]

[dependency-groups]
dev = ["pytest>=8", { include-group = "lint" }]
lint = ["ruff"]

[tool.poetry.dependencies]
python = "^3.11"
fastapi = "^0.110"
mylib = { path = "../mylib" }
pydantic = { version = "^2", extras = ["email"] }

[tool.poetry.group.test.dependencies]
hypothesis = "*"

[tool.uv]
dev-dependencies = ["mypy"]

[tool.uv.sources]
rich = { git = "https://github.com/Textualize/rich" }
`;
  const r = parseManifest('pyproject.toml', text);
  assert.deepEqual(names(r), [
    'pypi:fastapi', 'pypi:httpx', 'pypi:hypothesis', 'pypi:mkdocs-material', 'pypi:mypy', 'pypi:pydantic', 'pypi:pytest', 'pypi:ruff',
  ]);
});

test('pyproject diff', () => {
  const a = '[project]\ndependencies = ["httpx"]\n';
  const b = '[project]\ndependencies = ["httpx", "polars>=1"]\n';
  assert.deepEqual(added('pyproject.toml', a, b), ['polars']);
});

test('Cargo.toml: tables, inline tables, renames, targets, workspace', () => {
  const text = `
[package]
name = "demo"

[dependencies]
serde = { version = "1", features = ["derive"] }
tokio = "1"
local = { path = "../local" }
from_git = { git = "https://github.com/a/b" }
inherited = { workspace = true }
renamed = { package = "real-crate", version = "0.3" }

[dependencies.regex]
version = "1"

[dev-dependencies]
pretty_assertions = "1"

[target.'cfg(windows)'.dependencies]
winapi = "0.3"

[workspace.dependencies]
anyhow = "1"
`;
  const r = parseManifest('Cargo.toml', text);
  assert.deepEqual(names(r), ['crates:anyhow', 'crates:pretty_assertions', 'crates:real-crate', 'crates:regex', 'crates:serde', 'crates:tokio', 'crates:winapi']);
});

test('Cargo diff', () => {
  assert.deepEqual(added('Cargo.toml', '[dependencies]\nserde = "1"\n', '[dependencies]\nserde = "1"\nclap = "4"\n'), ['clap']);
});

test('go.mod: require blocks, single lines, local replaces', () => {
  const text = `module example.com/demo

go 1.22

require github.com/spf13/cobra v1.8.0

require (
	golang.org/x/net v0.20.0 // indirect
	github.com/local/thing v0.0.0
	// a comment
)

replace github.com/local/thing => ../thing
`;
  const r = parseManifest('go.mod', text);
  assert.deepEqual(names(r), ['go:github.com/spf13/cobra', 'go:golang.org/x/net']);
});

test('go.mod diff', () => {
  const a = 'module m\n\nrequire (\n\tgithub.com/a/b v1.0.0\n)\n';
  const b = 'module m\n\nrequire (\n\tgithub.com/a/b v1.1.0\n\tgithub.com/c/d v0.1.0\n)\n';
  assert.deepEqual(added('go.mod', a, b), ['github.com/c/d']);
});

test('Gemfile: gems, groups, custom sources, git/path', () => {
  const text = `source "https://rubygems.org"

gem "rails", "~> 7.1"
gem 'pg'
gem "local_gem", path: "../local_gem"
gem "edge", github: "rails/rails"

group :development, :test do
  gem "rspec-rails"
end

source "https://gems.internal.corp" do
  gem "secret_sauce"
end
`;
  const r = parseManifest('Gemfile', text);
  assert.deepEqual(names(r), ['rubygems:pg', 'rubygems:rails', 'rubygems:rspec-rails']);
});

test('Gemfile diff', () => {
  assert.deepEqual(added('Gemfile', 'gem "rails"\n', 'gem "rails"\ngem "sidekiq"\n'), ['sidekiq']);
});

test('lockfiles: package-lock, Cargo.lock, poetry.lock, uv.lock, Gemfile.lock, go.sum', () => {
  const lock = JSON.stringify({
    lockfileVersion: 3,
    packages: {
      '': { name: 'demo' },
      'node_modules/lodash': { version: '4.17.21', resolved: 'https://registry.npmjs.org/lodash/-/lodash-4.17.21.tgz' },
      'node_modules/a/node_modules/@scope/b': { version: '1.0.0', resolved: 'https://registry.npmjs.org/@scope/b/-/b-1.0.0.tgz' },
      'node_modules/linked': { link: true },
    },
  });
  assert.deepEqual(names(parseManifest('package-lock.json', lock)), ['npm:@scope/b', 'npm:lodash']);

  const cargoLock = `[[package]]
name = "serde"
version = "1.0.0"
source = "registry+https://github.com/rust-lang/crates.io-index"

[[package]]
name = "demo"
version = "0.1.0"
`;
  assert.deepEqual(names(parseManifest('Cargo.lock', cargoLock)), ['crates:serde']);

  const uvLock = `version = 1

[[package]]
name = "httpx"
version = "0.27.0"
source = { registry = "https://pypi.org/simple" }

[[package]]
name = "demo"
version = "0.1.0"
source = { editable = "." }
`;
  assert.deepEqual(names(parseManifest('uv.lock', uvLock)), ['pypi:httpx']);

  const gemLock = `GEM
  remote: https://rubygems.org/
  specs:
    rails (7.1.0)
      actionpack (= 7.1.0)
    pg (1.5.4)

PLATFORMS
  ruby
`;
  assert.deepEqual(names(parseManifest('Gemfile.lock', gemLock)), ['rubygems:pg', 'rubygems:rails']);

  const goSum = 'github.com/a/b v1.0.0 h1:abc=\ngithub.com/a/b v1.0.0/go.mod h1:def=\n';
  assert.deepEqual(names(parseManifest('go.sum', goSum)), ['go:github.com/a/b']);
});

test('toml reader: strings, arrays, inline tables, arrays of tables', () => {
  const t = parseToml(`
a = "x # not a comment"
b = 'lit\\eral'
c = [1, 2,
  3,]
d = { e = "f", g = { h = true } }
"quoted.key" = 1
[[p]]
n = "one"
[[p]]
n = "two"
m = """multi
line"""
`);
  assert.equal(t.a, 'x # not a comment');
  assert.equal(t.b, 'lit\\eral');
  assert.deepEqual(t.c, [1, 2, 3]);
  assert.equal(t.d.g.h, true);
  assert.equal(t['quoted.key'], 1);
  assert.deepEqual(t.p.map((x) => x.n), ['one', 'two']);
  assert.equal(t.p[1].m, 'multi\nline');
});

test('findLine locates dependencies for annotations', () => {
  assert.equal(findLine('a\n  "express": "^4"\n', { name: 'express' }), 2);
  assert.equal(findLine('requests\nhttpx==1\n', { name: 'httpx', spec: 'httpx==1' }), 2);
  assert.equal(findLine('nothing here', { name: 'zzz' }), null);
});
