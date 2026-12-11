import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { createCache } from './cache.js';
import { checkTargets } from './checks.js';
import { loadConfig } from './config.js';
import { resolveEcosystem, VERSION } from './constants.js';
import { gitLsFiles, gitRefExists, gitRoot, gitShow } from './git.js';
import { runInit, TARGETS } from './init.js';
import { parseCrateSpec, parseGemSpec, parseGoSpec, parseNpmSpec, parsePypiSpec } from './parse-command.js';
import { diffManifest, findLine, isLockfile, manifestKind, parseManifest } from './parse-manifest.js';
import { exitCode, jsonReport, textReport } from './report.js';

const HELP = `slopguard ${VERSION}: check packages before your agent installs them

Usage:
  slopguard check <eco>:<name> [...] [--json]   check named packages
  slopguard scan [path] [--json] [--no-lockfiles]
                                               check every dependency in all manifests
  slopguard diff --base <ref> [path] [--json]  check dependencies added since a git ref
  slopguard init [--claude|--codex|--cursor|--opencode|--all] [--dir <path>]
                                               install the hook, skill or agent rules
  slopguard hook                                run the Claude Code PreToolUse hook (stdin JSON)
  slopguard cache clear                         delete cached registry lookups
  slopguard --help | --version

Ecosystems: npm, pypi, crates, rubygems, go
  e.g. slopguard check npm:lodash pypi:requests go:github.com/spf13/cobra

Exit codes: 0 clean, 1 deny-level finding, 3 ask-level findings only, 2 usage error.
Config: .slopguard.json (allowlist, blocklist, minAgeDays, minWeeklyDownloads,
failClosed, disabledEcosystems, goPrivate). Docs: https://github.com/aijacob/slopguard`;

class UsageError extends Error {}

// Installed dependencies, build output and test fixtures are not the
// project's own dependency declarations.
const SKIP_DIRS = new Set([
  'node_modules', '.git', 'vendor', 'target', '.venv', 'venv', 'env', '.tox', 'dist', 'build', '__pycache__',
  '.next', '.nuxt', '.cache', 'bower_components', '.pnpm-store', 'site-packages', 'fixtures', '__fixtures__', 'testdata',
]);

function parseFlags(args, { valued = [] } = {}) {
  const flags = {};
  const rest = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith('--')) {
      const eq = a.indexOf('=');
      const key = eq > -1 ? a.slice(2, eq) : a.slice(2);
      if (eq > -1) flags[key] = a.slice(eq + 1);
      else if (valued.includes(key)) {
        if (args[i + 1] === undefined) throw new UsageError(`--${key} needs a value`);
        flags[key] = args[++i];
      } else flags[key] = true;
    } else if (a === '-h') flags.help = true;
    else rest.push(a);
  }
  return { flags, rest };
}

const SPEC_PARSERS = { npm: parseNpmSpec, pypi: parsePypiSpec, crates: parseCrateSpec, rubygems: parseGemSpec, go: parseGoSpec };

export function parseCheckArg(arg) {
  const i = arg.indexOf(':');
  if (i <= 0) throw new UsageError(`"${arg}" must look like <ecosystem>:<name>, e.g. npm:lodash`);
  const eco = resolveEcosystem(arg.slice(0, i));
  if (!eco) throw new UsageError(`unknown ecosystem "${arg.slice(0, i)}" (use npm, pypi, crates, rubygems or go)`);
  const parsed = SPEC_PARSERS[eco](arg.slice(i + 1));
  if (parsed.skip) throw new UsageError(`"${arg}": ${parsed.skip}`);
  return { ecosystem: eco, name: parsed.name, via: 'cli' };
}

function walk(dir, out = []) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name) && !e.name.startsWith('.')) walk(join(dir, e.name), out);
    } else if (manifestKind(e.name)) out.push(join(dir, e.name));
  }
  return out;
}

export function findManifests(root, { lockfiles = true } = {}) {
  const top = gitRoot(root);
  let files;
  if (top) {
    const listed = gitLsFiles(root);
    files = listed ? listed.map((f) => resolve(root, f)).filter((f) => existsSync(f)) : walk(root);
    files = files.filter((f) => manifestKind(f) && !relative(root, f).split(/[\\/]/).some((p) => SKIP_DIRS.has(p)));
  } else files = walk(root);
  if (!lockfiles) files = files.filter((f) => !isLockfile(f));
  return files.sort();
}

function targetsFromFile(file, root) {
  const text = readFileSync(file, 'utf8');
  const parsed = parseManifest(file, text);
  const rel = relative(root, file) || file;
  return parsed.deps.map((d) => ({ ...d, file: rel.split('\\').join('/'), line: findLine(text, d), via: 'scan' }));
}

async function runChecks(targets, cwd) {
  const { config, warnings } = loadConfig(cwd);
  const outcome = await checkTargets(targets, { config, cache: createCache() });
  outcome.warnings = [...warnings, ...outcome.warnings];
  return outcome;
}

function emit(outcome, flags, io, header) {
  if (flags.json) io.out(JSON.stringify(jsonReport(outcome), null, 2));
  else {
    if (header) io.err(header);
    for (const w of outcome.warnings) io.err(w);
    io.out(textReport(outcome, { verbose: Boolean(flags.verbose) }));
  }
  return exitCode(outcome.decision);
}

export async function scanCommand(path, flags, io) {
  const root = resolve(path || '.');
  if (!existsSync(root)) throw new UsageError(`path not found: ${root}`);
  const files = statSync(root).isFile() ? [root] : findManifests(root, { lockfiles: !flags['no-lockfiles'] });
  const base = statSync(root).isFile() ? resolve(root, '..') : root;
  const targets = files.flatMap((f) => targetsFromFile(f, base));
  const outcome = await runChecks(targets, base);
  return emit(outcome, flags, io, flags.json ? null : `slopguard: scanning ${files.length} manifest${files.length === 1 ? '' : 's'} in ${root}`);
}

export async function collectDiffTargets(root, base) {
  const files = findManifests(root, { lockfiles: false });
  const targets = [];
  for (const file of files) {
    const rel = relative(root, file).split('\\').join('/');
    const before = gitShow(root, base, rel);
    const after = readFileSync(file, 'utf8');
    if (before === after) continue;
    for (const d of diffManifest(file, before, after).added) targets.push({ ...d, file: rel, via: `diff ${base}` });
  }
  return targets;
}

export async function diffCommand(path, flags, io) {
  const root = resolve(path || '.');
  if (!flags.base || flags.base === true) throw new UsageError('diff needs --base <ref>, e.g. slopguard diff --base origin/main');
  if (!gitRoot(root)) throw new UsageError(`${root} is not inside a git repository`);
  if (!gitRefExists(root, flags.base)) throw new UsageError(`git ref not found: ${flags.base} (fetch it first, e.g. git fetch origin ${flags.base})`);
  const targets = await collectDiffTargets(root, flags.base);
  const outcome = await runChecks(targets, root);
  return emit(outcome, flags, io, flags.json ? null : `slopguard: dependencies added since ${flags.base}`);
}

export async function main(argv, io = defaultIO()) {
  try {
    const [cmd, ...rest] = argv;
    if (!cmd || cmd === '--help' || cmd === '-h' || cmd === 'help') {
      io.out(HELP);
      return cmd ? 0 : 2;
    }
    if (cmd === '--version' || cmd === '-v' || cmd === 'version') {
      io.out(VERSION);
      return 0;
    }
    if (cmd === 'check') {
      const { flags, rest: names } = parseFlags(rest);
      if (flags.help) {
        io.out(HELP);
        return 0;
      }
      if (!names.length) throw new UsageError('check needs at least one <ecosystem>:<name>');
      const targets = names.map(parseCheckArg);
      return emit(await runChecks(targets, process.cwd()), { ...flags, verbose: true }, io);
    }
    if (cmd === 'scan') {
      const { flags, rest: paths } = parseFlags(rest);
      if (paths.length > 1) throw new UsageError('scan takes at most one path');
      return await scanCommand(paths[0], flags, io);
    }
    if (cmd === 'diff') {
      const { flags, rest: paths } = parseFlags(rest, { valued: ['base'] });
      if (paths.length > 1) throw new UsageError('diff takes at most one path');
      return await diffCommand(paths[0], flags, io);
    }
    if (cmd === 'init') {
      const { flags, rest: extra } = parseFlags(rest, { valued: ['dir'] });
      if (extra.length) throw new UsageError(`unexpected argument: ${extra[0]}`);
      const unknown = Object.keys(flags).filter((k) => !TARGETS.includes(k) && k !== 'all' && k !== 'dir');
      if (unknown.length) throw new UsageError(`unknown option --${unknown[0]}`);
      let targets = flags.all ? TARGETS : TARGETS.filter((t) => flags[t]);
      if (!targets.length) targets = ['claude'];
      const dir = typeof flags.dir === 'string' ? flags.dir : process.cwd();
      const { results, invocation } = runInit(dir, targets);
      for (const r of results) {
        const rel = relative(process.cwd(), r.file);
        io.out(`${r.status.padEnd(9)} ${rel && !rel.startsWith('..') ? rel : r.file}`);
      }
      if (invocation.kind === 'npx') io.err('note: slopguard is running from an npx cache, so the hook uses "npx -y". Install it (npm i -D @aijacob/slopguard) for faster hooks, then rerun init.');
      return 0;
    }
    if (cmd === 'hook') {
      await import('../hooks/pretooluse.mjs');
      return new Promise(() => {}); // the hook script exits the process itself
    }
    if (cmd === 'cache') {
      if (rest[0] !== 'clear') throw new UsageError('usage: slopguard cache clear');
      const cache = createCache();
      cache.clear();
      io.out(`cleared ${cache.root}`);
      return 0;
    }
    throw new UsageError(`unknown command "${cmd}"`);
  } catch (err) {
    if (err instanceof UsageError) {
      io.err(`slopguard: ${err.message}\nRun "slopguard --help" for usage.`);
      return 2;
    }
    io.err(`slopguard: ${err && err.stack ? err.stack : err}`);
    return 2;
  }
}

function defaultIO() {
  return {
    out: (s) => process.stdout.write(`${s}\n`),
    err: (s) => process.stderr.write(`${s}\n`),
  };
}
