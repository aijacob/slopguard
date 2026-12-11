import * as npm from './npm.js';
import * as pypi from './pypi.js';
import * as crates from './crates.js';
import * as rubygems from './rubygems.js';
import * as go from './go.js';

export const registries = { npm, pypi, crates, rubygems, go };

export function lookup(ecosystem, name, opts) {
  const reg = registries[ecosystem];
  if (!reg) throw new Error(`unknown ecosystem: ${ecosystem}`);
  return reg.lookup(name, opts);
}
