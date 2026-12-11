#!/usr/bin/env node
// slopguard PreToolUse hook for Claude Code.
// Reads the hook input JSON on stdin and prints a PreToolUse decision on
// stdout. It never crashes the session: any internal error prints a one-line
// warning and lets the normal permission flow continue.

const HINT = /\b(npm|npx|pnpm|pnpx|yarn|bunx?|pip\d*(\.\d+)?|python|py|pypy|uvx?|pipx|poetry|pdm|cargo|go|gem|bundler?|corepack)\b/;
const MANIFEST = /(^|[\\/])(package\.json|pyproject\.toml|Cargo\.toml|go\.mod|Gemfile|requirements[^\\/]*\.(txt|in))$/i;

let finished = false;
function finish(obj) {
  if (finished) return;
  finished = true;
  if (obj) process.stdout.write(`${JSON.stringify(obj)}\n`);
  process.exit(0);
}

function warnAndAllow(message) {
  const line = `slopguard: internal error, not blocking (${String(message).split('\n')[0]})`;
  process.stderr.write(`${line}\n`);
  finish({ systemMessage: line });
}

process.on('uncaughtException', (err) => warnAndAllow(err && err.message));
process.on('unhandledRejection', (err) => warnAndAllow(err && err.message));

function readStdin() {
  return new Promise((resolve) => {
    let data = '';
    const timer = setTimeout(() => resolve(data), 5000);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (c) => {
      data += c;
    });
    process.stdin.on('end', () => {
      clearTimeout(timer);
      resolve(data);
    });
    process.stdin.on('error', () => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

async function main() {
  const raw = await readStdin();
  if (!raw.trim()) return finish(null);
  const input = JSON.parse(raw);
  const tool = input && input.tool_name;
  const ti = (input && input.tool_input) || {};
  // Fast exit for the vast majority of tool calls.
  if ((tool === 'Bash' || tool === 'PowerShell') && !HINT.test(String(ti.command || ''))) return finish(null);
  if ((tool === 'Edit' || tool === 'Write' || tool === 'MultiEdit') && !MANIFEST.test(String(ti.file_path || ''))) return finish(null);
  if (!['Bash', 'PowerShell', 'Edit', 'Write', 'MultiEdit'].includes(tool)) return finish(null);

  const { runHook } = await import('../src/hook.js');
  const out = await runHook(input);
  if (out && out.systemMessage) process.stderr.write(`${out.systemMessage}\n`);
  finish(out);
}

main().catch((err) => warnAndAllow(err && err.message));
