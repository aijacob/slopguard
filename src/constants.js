import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

let version = '0.0.0';
try {
  version = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;
} catch {
  // keep default
}
export const VERSION = version;
export const PACKAGE_NAME = '@aijacob/slopguard';
export const USER_AGENT = `slopguard/${VERSION} (+https://github.com/aijacob/slopguard)`;
export const TIMEOUT_MS = 4000;

export const ECOSYSTEMS = ['npm', 'pypi', 'crates', 'rubygems', 'go'];

export const REGISTRY_LABEL = {
  npm: 'npm',
  pypi: 'PyPI',
  crates: 'crates.io',
  rubygems: 'RubyGems',
  go: 'the Go module proxy',
};

export const ECOSYSTEM_ALIASES = {
  npm: 'npm',
  node: 'npm',
  js: 'npm',
  pypi: 'pypi',
  pip: 'pypi',
  py: 'pypi',
  python: 'pypi',
  crates: 'crates',
  crate: 'crates',
  cargo: 'crates',
  'crates.io': 'crates',
  rust: 'crates',
  rubygems: 'rubygems',
  gem: 'rubygems',
  gems: 'rubygems',
  ruby: 'rubygems',
  go: 'go',
  golang: 'go',
};

export function resolveEcosystem(value) {
  return ECOSYSTEM_ALIASES[String(value || '').toLowerCase()] || null;
}
