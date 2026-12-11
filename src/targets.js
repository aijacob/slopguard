import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { gitShow } from './git.js';
import { parseCommand } from './parse-command.js';
import { diffManifest, isLockfile, manifestKind, parseRequirements } from './parse-manifest.js';

// Paths inside the working directory are shown relative to it.
function displayPath(cwd, file) {
  const rel = relative(cwd, file);
  return rel && !rel.startsWith('..') && !isAbsolute(rel) ? rel.split('\\').join('/') : file;
}

function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

// npx / bunx / dlx run a locally installed binary when one exists, so a
// command like `npx tsc` in a TypeScript project is not a registry fetch.
export function isInstalledLocally(dir, name) {
  const bin = name.startsWith('@') ? name.split('/')[1] : name;
  let d = resolve(dir);
  for (;;) {
    const nm = join(d, 'node_modules');
    if (
      existsSync(join(nm, '.bin', bin)) ||
      existsSync(join(nm, '.bin', `${bin}.cmd`)) ||
      existsSync(join(nm, name, 'package.json'))
    ) {
      return true;
    }
    const parent = dirname(d);
    if (parent === d) return false;
    d = parent;
  }
}

// Reads a requirements file plus anything it includes with -r.
export function requirementTargets(file, seen = new Set(), depth = 0) {
  const abs = resolve(file);
  if (seen.has(abs) || depth > 5) return [];
  seen.add(abs);
  const text = readText(abs);
  if (text === null) return [];
  const parsed = parseRequirements(text);
  const out = parsed.deps.map((d) => ({ ...d, file: abs, via: 'requirements file' }));
  for (const inc of parsed.includes) out.push(...requirementTargets(resolve(dirname(abs), inc), seen, depth + 1));
  return out;
}

const MANIFESTS_FOR = {
  npm: ['package.json'],
  pypi: ['pyproject.toml'],
  rubygems: ['Gemfile'],
};

// Dependencies added to a manifest since git HEAD (all of them when the file
// is not tracked or git is unavailable).
export function manifestChangeTargets(dir, ecosystem) {
  const out = [];
  for (const name of MANIFESTS_FOR[ecosystem] || []) {
    const file = join(dir, name);
    const current = readText(file);
    if (current === null) continue;
    const before = gitShow(dir, 'HEAD', name);
    const { added } = diffManifest(file, before, current);
    for (const d of added) out.push({ ...d, file, via: `${name} changed since HEAD` });
  }
  return out;
}

export function targetsFromCommand(command, cwd = process.cwd()) {
  const parsed = parseCommand(command);
  const targets = [];
  const skipped = [...parsed.skipped];
  for (const p of parsed.packages) {
    const dir = resolve(cwd, p.cwd || '.');
    if (p.exec && p.ecosystem === 'npm' && isInstalledLocally(dir, p.name)) {
      skipped.push({ raw: p.spec, reason: 'installed locally', manager: p.manager });
      continue;
    }
    targets.push({ ecosystem: p.ecosystem, name: p.name, via: p.manager });
  }
  for (const rf of parsed.requirementFiles) {
    targets.push(...requirementTargets(resolve(cwd, rf.cwd || '.', rf.path)));
  }
  for (const mc of parsed.manifestChecks) {
    targets.push(...manifestChangeTargets(resolve(cwd, mc.cwd || '.'), mc.ecosystem));
  }
  return { targets: targets.map((t) => (t.file ? { ...t, file: displayPath(cwd, t.file) } : t)), skipped };
}

function applyEdit(text, oldString, newString, replaceAll) {
  if (typeof oldString !== 'string' || typeof newString !== 'string') return text;
  if (oldString === '') return text + newString;
  if (!text.includes(oldString)) return text;
  return replaceAll ? text.split(oldString).join(newString) : text.replace(oldString, () => newString);
}

// Edit / Write / MultiEdit on a manifest: check only dependencies the change adds.
export function targetsFromFileTool(toolName, input, cwd = process.cwd()) {
  const filePath = input && input.file_path;
  if (typeof filePath !== 'string') return { targets: [], skipped: [] };
  const abs = isAbsolute(filePath) ? filePath : resolve(cwd, filePath);
  const kind = manifestKind(abs);
  if (!kind || isLockfile(abs)) return { targets: [], skipped: [] };
  const before = readText(abs) || '';
  let after = before;
  if (toolName === 'Write') after = typeof input.content === 'string' ? input.content : before;
  else if (toolName === 'Edit') after = applyEdit(before, input.old_string, input.new_string, input.replace_all);
  else if (toolName === 'MultiEdit' && Array.isArray(input.edits)) {
    for (const e of input.edits) after = applyEdit(after, e.old_string, e.new_string, e.replace_all);
  } else return { targets: [], skipped: [] };
  if (after === before) return { targets: [], skipped: [] };
  const diff = diffManifest(abs, before, after);
  const file = displayPath(cwd, abs);
  const targets = diff.added.map((d) => ({ ...d, file, via: `${toolName} ${file}` }));
  for (const inc of diff.includes) {
    for (const t of requirementTargets(resolve(dirname(abs), inc))) targets.push({ ...t, file: displayPath(cwd, t.file) });
  }
  return { targets, skipped: [] };
}
