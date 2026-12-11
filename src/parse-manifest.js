import { compareKey } from './names.js';
import { parseCrateSpec, parseNpmSpec, parsePypiSpec } from './parse-command.js';
import { parseToml } from './toml.js';

// Each parser returns { deps: [{ ecosystem, name, spec }], skipped: [...], includes: [paths] }.

export const MANIFEST_NAMES = ['package.json', 'pyproject.toml', 'Cargo.toml', 'go.mod', 'Gemfile'];
export const LOCKFILE_NAMES = ['package-lock.json', 'npm-shrinkwrap.json', 'Cargo.lock', 'poetry.lock', 'uv.lock', 'Gemfile.lock', 'go.sum'];

export function isRequirementsFile(name) {
  return /^requirements.*\.(txt|in)$/i.test(name);
}

// Splits on both separators so Windows paths work on every platform.
const baseName = (p) => String(p).split(/[\\/]/).pop();

export function manifestKind(filePath) {
  const name = baseName(filePath);
  if (MANIFEST_NAMES.includes(name)) return name;
  if (LOCKFILE_NAMES.includes(name)) return name;
  if (isRequirementsFile(name)) return 'requirements.txt';
  return null;
}

export function isLockfile(filePath) {
  return LOCKFILE_NAMES.includes(baseName(filePath));
}

const empty = () => ({ deps: [], skipped: [], includes: [] });

const NPM_NON_REGISTRY = /^(file:|link:|portal:|workspace:|git\+|git:|github:|gitlab:|bitbucket:|gist:|https?:|\.{0,2}\/|~|[A-Za-z]:\\)|:\/\//;

export function parsePackageJson(text) {
  const out = empty();
  let pkg;
  try {
    pkg = JSON.parse(text);
  } catch {
    out.error = 'invalid JSON';
    return out;
  }
  if (!pkg || typeof pkg !== 'object') return out;
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    const deps = pkg[field];
    if (!deps || typeof deps !== 'object') continue;
    for (const [name, range] of Object.entries(deps)) {
      const r = typeof range === 'string' ? range.trim() : '';
      if (r.startsWith('npm:')) {
        const real = parseNpmSpec(r.slice(4));
        if (real.skip) out.skipped.push({ raw: `${name}: ${r}`, reason: real.skip });
        else out.deps.push({ ecosystem: 'npm', name: real.name, spec: `${name}@${r}`, field });
        continue;
      }
      if (NPM_NON_REGISTRY.test(r) || /^[^@\s/]+\/[^\s/]+(#.*)?$/.test(r)) {
        out.skipped.push({ raw: `${name}: ${r}`, reason: 'non-registry source' });
        continue;
      }
      const parsed = parseNpmSpec(name);
      if (parsed.skip) out.skipped.push({ raw: name, reason: parsed.skip });
      else out.deps.push({ ecosystem: 'npm', name: parsed.name, spec: `${name}@${r}`, field });
    }
  }
  return out;
}

export function parseRequirements(text) {
  const out = empty();
  const joined = String(text).replace(/\r\n?/g, '\n').replace(/\\\n/g, ' ');
  for (let line of joined.split('\n')) {
    line = line.replace(/(^|\s)#.*$/, '').trim();
    if (!line) continue;
    const inc = /^(?:-r|--requirement)(?:\s+|=)?(\S+)/.exec(line);
    if (inc) {
      out.includes.push(inc[1]);
      continue;
    }
    if (line.startsWith('-')) {
      out.skipped.push({ raw: line, reason: 'pip option line' });
      continue;
    }
    const spec = line.split(/\s+--/)[0].trim();
    const parsed = parsePypiSpec(spec);
    if (parsed.skip) out.skipped.push({ raw: spec, reason: parsed.skip });
    else out.deps.push({ ecosystem: 'pypi', name: parsed.name, spec });
  }
  return out;
}

function pushPep508(out, list, field) {
  if (!Array.isArray(list)) return;
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const parsed = parsePypiSpec(item);
    if (parsed.skip) out.skipped.push({ raw: item, reason: parsed.skip });
    else out.deps.push({ ecosystem: 'pypi', name: parsed.name, spec: item, field });
  }
}

export function parsePyproject(text) {
  const out = empty();
  const t = parseToml(text);
  const nonRegistry = new Set();
  const uvSources = t.tool && t.tool.uv && t.tool.uv.sources;
  if (uvSources && typeof uvSources === 'object') {
    for (const [name, src] of Object.entries(uvSources)) {
      if (src && typeof src === 'object' && (src.path || src.git || src.url || src.workspace || src.index)) nonRegistry.add(compareKey('pypi', name));
    }
  }
  const project = t.project || {};
  pushPep508(out, project.dependencies, 'project.dependencies');
  for (const [group, list] of Object.entries(project['optional-dependencies'] || {})) pushPep508(out, list, `project.optional-dependencies.${group}`);
  for (const [group, list] of Object.entries(t['dependency-groups'] || {})) pushPep508(out, list, `dependency-groups.${group}`);
  const pdm = t.tool && t.tool.pdm;
  if (pdm && pdm['dev-dependencies']) for (const [group, list] of Object.entries(pdm['dev-dependencies'])) pushPep508(out, list, `tool.pdm.dev-dependencies.${group}`);
  if (t.tool && t.tool.uv) pushPep508(out, t.tool.uv['dev-dependencies'], 'tool.uv.dev-dependencies');

  const poetry = t.tool && t.tool.poetry;
  if (poetry) {
    const tables = [
      ['tool.poetry.dependencies', poetry.dependencies],
      ['tool.poetry.dev-dependencies', poetry['dev-dependencies']],
    ];
    for (const [g, v] of Object.entries(poetry.group || {})) tables.push([`tool.poetry.group.${g}.dependencies`, v && v.dependencies]);
    for (const [field, table] of tables) {
      if (!table || typeof table !== 'object') continue;
      for (const [name, value] of Object.entries(table)) {
        if (name.toLowerCase() === 'python') continue;
        const v = Array.isArray(value) ? value[0] : value;
        if (v && typeof v === 'object' && (v.path || v.git || v.url || v.source)) {
          out.skipped.push({ raw: name, reason: 'path, git, url or custom source' });
          continue;
        }
        const parsed = parsePypiSpec(name);
        if (parsed.skip) out.skipped.push({ raw: name, reason: parsed.skip });
        else out.deps.push({ ecosystem: 'pypi', name: parsed.name, spec: name, field });
      }
    }
  }
  out.deps = out.deps.filter((d) => {
    if (nonRegistry.has(compareKey('pypi', d.name))) {
      out.skipped.push({ raw: d.name, reason: 'tool.uv.sources points elsewhere' });
      return false;
    }
    return true;
  });
  return out;
}

function cargoTable(out, table, field) {
  if (!table || typeof table !== 'object') return;
  for (const [key, value] of Object.entries(table)) {
    let name = key;
    if (value && typeof value === 'object') {
      if (value.path || value.git || value.registry || value['registry-index'] || value.workspace === true) {
        out.skipped.push({ raw: key, reason: value.workspace === true ? 'inherited from workspace' : 'path, git or custom registry' });
        continue;
      }
      if (typeof value.package === 'string') name = value.package;
    }
    const parsed = parseCrateSpec(name);
    if (parsed.skip) out.skipped.push({ raw: key, reason: parsed.skip });
    else out.deps.push({ ecosystem: 'crates', name: parsed.name, spec: key, field });
  }
}

export function parseCargoToml(text) {
  const out = empty();
  const t = parseToml(text);
  const kinds = ['dependencies', 'dev-dependencies', 'build-dependencies'];
  for (const k of kinds) cargoTable(out, t[k], k);
  for (const [target, tables] of Object.entries(t.target || {})) {
    for (const k of kinds) cargoTable(out, tables && tables[k], `target.${target}.${k}`);
  }
  if (t.workspace) cargoTable(out, t.workspace.dependencies, 'workspace.dependencies');
  return out;
}

export function parseGoMod(text) {
  const out = empty();
  const src = String(text).replace(/\r\n?/g, '\n');
  const replacedLocal = new Set();
  for (const m of src.matchAll(/^\s*replace\s+(?:\(\s*\n([\s\S]*?)\n\s*\)|(.+))$/gm)) {
    const block = m[1] || m[2] || '';
    for (const line of block.split('\n')) {
      const r = /^\s*(\S+)(?:\s+\S+)?\s*=>\s*(\S+)/.exec(line);
      if (r && /^[.\\/]/.test(r[2])) replacedLocal.add(r[1]);
    }
  }
  const addReq = (line) => {
    const r = /^\s*(\S+)\s+(\S+)/.exec(line.replace(/\/\/.*$/, ''));
    if (!r) return;
    if (replacedLocal.has(r[1])) {
      out.skipped.push({ raw: r[1], reason: 'replaced with a local path' });
      return;
    }
    out.deps.push({ ecosystem: 'go', name: r[1], spec: `${r[1]}@${r[2]}`, indirect: /\/\/\s*indirect/.test(line) });
  };
  let inBlock = false;
  for (const line of src.split('\n')) {
    if (inBlock) {
      if (/^\s*\)/.test(line)) inBlock = false;
      else if (line.trim() && !line.trim().startsWith('//')) addReq(line);
      continue;
    }
    if (/^\s*require\s*\(\s*$/.test(line)) inBlock = true;
    else {
      const single = /^\s*require\s+(.+)$/.exec(line);
      if (single) addReq(single[1]);
    }
  }
  return out;
}

export function parseGemfile(text) {
  const out = empty();
  const stack = [];
  for (const raw of String(text).replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/(^|\s)#.*$/, '');
    if (/^\s*end\b/.test(line)) {
      stack.pop();
      continue;
    }
    const src = /^\s*source\s+['"]([^'"]+)['"]\s*do\b/.exec(line);
    if (src) {
      stack.push(/rubygems\.org/.test(src[1]) ? 'ok' : 'custom');
      continue;
    }
    if (/\bdo\s*(\|[^|]*\|)?\s*$/.test(line)) {
      stack.push('ok');
      continue;
    }
    const gem = /^\s*gem\s*\(?\s*['"]([^'"]+)['"](.*)$/.exec(line);
    if (!gem) continue;
    if (stack.includes('custom')) {
      out.skipped.push({ raw: gem[1], reason: 'custom gem source block' });
      continue;
    }
    if (/\b(path|git|github|gist|bitbucket|source)\s*(:|=>)/.test(gem[2])) {
      out.skipped.push({ raw: gem[1], reason: 'path, git or custom source' });
      continue;
    }
    out.deps.push({ ecosystem: 'rubygems', name: gem[1], spec: gem[1] });
  }
  return out;
}

// ---------- lockfiles (used by `slopguard scan`) ----------

export function parsePackageLock(text) {
  const out = empty();
  let lock;
  try {
    lock = JSON.parse(text);
  } catch {
    out.error = 'invalid JSON';
    return out;
  }
  const seen = new Set();
  const add = (name, entry) => {
    if (!name || seen.has(name)) return;
    if (entry && (entry.link || (entry.resolved && !/registry\.npmjs\.org/.test(entry.resolved)))) {
      out.skipped.push({ raw: name, reason: 'non-registry source' });
      return;
    }
    seen.add(name);
    out.deps.push({ ecosystem: 'npm', name: entry && entry.name && entry.name !== name ? entry.name : name, spec: name });
  };
  if (lock.packages && typeof lock.packages === 'object') {
    for (const [key, entry] of Object.entries(lock.packages)) {
      const i = key.lastIndexOf('node_modules/');
      if (i === -1) continue;
      add(key.slice(i + 'node_modules/'.length), entry);
    }
  } else if (lock.dependencies) {
    const walk = (deps) => {
      for (const [name, entry] of Object.entries(deps || {})) {
        add(name, entry);
        if (entry && entry.dependencies) walk(entry.dependencies);
      }
    };
    walk(lock.dependencies);
  }
  return out;
}

export function parseTomlLock(text, ecosystem) {
  const out = empty();
  const t = parseToml(text);
  for (const p of Array.isArray(t.package) ? t.package : []) {
    if (!p || typeof p.name !== 'string') continue;
    if (ecosystem === 'crates') {
      if (!p.source || !/crates\.io-index|index\.crates\.io/.test(String(p.source))) continue;
    } else if (p.source && typeof p.source === 'object') {
      const reg = p.source.registry || p.source.url || '';
      if (p.source.editable || p.source.path || p.source.git || p.source.virtual || p.source.directory || (reg && !/pypi\.org/.test(reg))) continue;
      if (p.source.type && p.source.type !== 'legacy') continue;
    }
    out.deps.push({ ecosystem, name: p.name, spec: `${p.name}@${p.version || ''}` });
  }
  return out;
}

export function parseGemfileLock(text) {
  const out = empty();
  let section = null;
  let remoteOk = false;
  for (const line of String(text).replace(/\r\n?/g, '\n').split('\n')) {
    if (/^\S/.test(line)) {
      section = line.trim();
      remoteOk = false;
      continue;
    }
    if (section !== 'GEM') continue;
    const remote = /^\s{2}remote:\s*(\S+)/.exec(line);
    if (remote) remoteOk = /rubygems\.org/.test(remote[1]);
    const spec = /^ {4}([A-Za-z0-9._-]+) \(/.exec(line);
    if (spec && remoteOk) out.deps.push({ ecosystem: 'rubygems', name: spec[1], spec: spec[1] });
  }
  return out;
}

export function parseGoSum(text) {
  const out = empty();
  const seen = new Set();
  for (const line of String(text).split('\n')) {
    const m = /^(\S+)\s+v\S+?(\/go\.mod)?\s+h1:/.exec(line);
    if (m && !seen.has(m[1])) {
      seen.add(m[1]);
      out.deps.push({ ecosystem: 'go', name: m[1], spec: m[1] });
    }
  }
  return out;
}

export function parseManifest(filePath, text) {
  switch (manifestKind(filePath)) {
    case 'package.json':
      return parsePackageJson(text);
    case 'requirements.txt':
      return parseRequirements(text);
    case 'pyproject.toml':
      return parsePyproject(text);
    case 'Cargo.toml':
      return parseCargoToml(text);
    case 'go.mod':
      return parseGoMod(text);
    case 'Gemfile':
      return parseGemfile(text);
    case 'package-lock.json':
    case 'npm-shrinkwrap.json':
      return parsePackageLock(text);
    case 'Cargo.lock':
      return parseTomlLock(text, 'crates');
    case 'poetry.lock':
    case 'uv.lock':
      return parseTomlLock(text, 'pypi');
    case 'Gemfile.lock':
      return parseGemfileLock(text);
    case 'go.sum':
      return parseGoSum(text);
    default:
      return empty();
  }
}

function depKey(d) {
  return `${d.ecosystem}:${compareKey(d.ecosystem, d.name)}`;
}

// Dependencies present in newText but not in oldText.
export function diffManifest(filePath, oldText, newText) {
  const before = oldText ? parseManifest(filePath, oldText) : empty();
  const after = parseManifest(filePath, newText || '');
  const had = new Set(before.deps.map(depKey));
  const seen = new Set();
  const added = [];
  for (const d of after.deps) {
    const k = depKey(d);
    if (had.has(k) || seen.has(k)) continue;
    seen.add(k);
    added.push({ ...d, line: findLine(newText, d) });
  }
  const hadIncludes = new Set(before.includes);
  return { added, includes: after.includes.filter((x) => !hadIncludes.has(x)), allIncludes: after.includes, error: after.error };
}

// 1-based line of a dependency inside its manifest, for annotations.
export function findLine(text, dep) {
  const lines = String(text || '').split(/\r?\n/);
  const names = [dep.spec, dep.name].filter(Boolean).map((n) => String(n).split(/[@\s[<>=!~;]/)[0] || String(n));
  const candidates = [...new Set([dep.name, ...names])].filter(Boolean);
  for (const n of candidates) {
    const esc = n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const patterns = [new RegExp(`["']${esc}["']`, 'i'), new RegExp(`^\\s*${esc}(\\s|\\[|=|<|>|~|!|;|@|$)`, 'i'), new RegExp(`(^|[\\s/"'])${esc}($|[\\s"'@=<>\\[])`, 'i')];
    for (const re of patterns) {
      const idx = lines.findIndex((l) => re.test(l));
      if (idx !== -1) return idx + 1;
    }
  }
  return null;
}
