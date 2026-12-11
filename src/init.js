import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { PACKAGE_NAME, ROOT } from './constants.js';

export const TARGETS = ['claude', 'codex', 'cursor', 'opencode'];
const START = '<!-- slopguard:start -->';
const END = '<!-- slopguard:end -->';

const posix = (p) => p.split(sep).join('/');

// How the installed files should invoke slopguard. A copy inside the project's
// node_modules is referenced through ${CLAUDE_PROJECT_DIR} (a placeholder
// Claude Code substitutes itself, on every platform) so the settings file
// stays portable; a global install is referenced by absolute path; a one-off
// npx cache falls back to `npx -y`, which always resolves.
export function invocation(projectDir, root = ROOT) {
  const rel = relative(projectDir, root);
  const inProject = rel && !rel.startsWith('..') && posix(rel).startsWith('node_modules/');
  if (inProject) {
    return {
      hook: `node "\${CLAUDE_PROJECT_DIR}/${posix(rel)}/hooks/pretooluse.mjs"`,
      cli: `node ${posix(rel)}/bin/slopguard.js`,
      kind: 'project',
    };
  }
  if (/[\\/]_npx[\\/]/.test(root)) {
    return { hook: `npx -y ${PACKAGE_NAME} hook`, cli: `npx -y ${PACKAGE_NAME}`, kind: 'npx' };
  }
  return {
    hook: `node "${posix(join(root, 'hooks', 'pretooluse.mjs'))}"`,
    cli: `node "${posix(join(root, 'bin', 'slopguard.js'))}"`,
    kind: 'absolute',
  };
}

function writeIfChanged(file, content, results) {
  const prev = existsSync(file) ? readFileSync(file, 'utf8') : null;
  if (prev === content) {
    results.push({ file, status: 'unchanged' });
    return;
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content);
  results.push({ file, status: prev === null ? 'created' : 'updated' });
}

function upsertBlock(file, block, results) {
  const prev = existsSync(file) ? readFileSync(file, 'utf8') : '';
  let next;
  const s = prev.indexOf(START);
  const e = prev.indexOf(END);
  if (s !== -1 && e !== -1 && e > s) {
    next = prev.slice(0, s) + block.trim() + prev.slice(e + END.length);
  } else {
    next = prev ? `${prev.replace(/\s*$/, '')}\n\n${block.trim()}\n` : `${block.trim()}\n`;
  }
  writeIfChanged(file, next, results);
}

const MATCHER = 'Bash|PowerShell|Edit|Write|MultiEdit';

export function initClaude(projectDir, inv, results) {
  const settingsFile = join(projectDir, '.claude', 'settings.json');
  let settings = {};
  if (existsSync(settingsFile)) {
    try {
      settings = JSON.parse(readFileSync(settingsFile, 'utf8'));
    } catch (err) {
      results.push({ file: settingsFile, status: `skipped (invalid JSON: ${err.message})` });
      settings = null;
    }
  }
  if (settings) {
    settings.hooks = settings.hooks || {};
    const pre = Array.isArray(settings.hooks.PreToolUse) ? settings.hooks.PreToolUse : [];
    const entry = { matcher: MATCHER, hooks: [{ type: 'command', command: inv.hook, timeout: 30 }] };
    // Only ever replace our own entry, never another tool's hook.
    const ours = (h) => String(h.command || '') === inv.hook || /slopguard/i.test(String(h.command || ''));
    const idx = pre.findIndex((m) => Array.isArray(m.hooks) && m.hooks.some(ours));
    if (idx === -1) pre.push(entry);
    else pre[idx] = entry;
    settings.hooks.PreToolUse = pre;
    writeIfChanged(settingsFile, `${JSON.stringify(settings, null, 2)}\n`, results);
  }
  const skill = readFileSync(join(ROOT, 'skills', 'slopguard', 'SKILL.md'), 'utf8').split('node "${CLAUDE_PLUGIN_ROOT}/bin/slopguard.js"').join(inv.cli);
  writeIfChanged(join(projectDir, '.claude', 'skills', 'slopguard', 'SKILL.md'), skill, results);
}

export function runInit(projectDir, targets, { root = ROOT } = {}) {
  const dir = resolve(projectDir);
  const inv = invocation(dir, root);
  const results = [];
  const snippet = readFileSync(join(ROOT, 'adapters', 'AGENTS.md'), 'utf8').split('{{SLOPGUARD}}').join(inv.cli);
  const set = new Set(targets);
  if (set.has('claude')) initClaude(dir, inv, results);
  if (set.has('codex') || set.has('opencode')) upsertBlock(join(dir, 'AGENTS.md'), snippet, results);
  if (set.has('cursor')) {
    const mdc = readFileSync(join(ROOT, 'adapters', '.cursor', 'rules', 'slopguard.mdc'), 'utf8').split('{{SLOPGUARD}}').join(inv.cli);
    writeIfChanged(join(dir, '.cursor', 'rules', 'slopguard.mdc'), mdc, results);
  }
  return { results, invocation: inv };
}
