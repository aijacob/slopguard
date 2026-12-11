import { isValidNpmName } from './names.js';
import { splitCommands, tokenize } from './shell.js';

// Result of parsing one shell command line.
//   packages:          [{ ecosystem, name, spec, manager, exec, cwd }]
//   requirementFiles:  [{ path, cwd, manager }]   (pip -r / uv add -r)
//   manifestChecks:    [{ ecosystem, manager, cwd }] (bare installs)
//   skipped:           [{ raw, reason, manager }]
// `cwd` is relative to where the command starts ('' = same directory).

const WRAPPERS = {
  sudo: { valued: ['-u', '-g', '-h', '-p', '-C', '-D', '-R', '-r', '-t', '-T', '-U', '--user', '--group', '--host', '--prompt', '--chdir'] },
  doas: { valued: ['-u', '-C'] },
  env: { valued: ['-u', '--unset', '-C', '--chdir', '-S', '--split-string'] },
  nice: { valued: ['-n', '--adjustment'] },
  timeout: { valued: ['-k', '--kill-after', '-s', '--signal'], positionalsToSkip: 1 },
  exec: { valued: ['-a'] },
  time: { valued: ['-f', '--format', '-o', '--output'] },
  nohup: { valued: [] },
  command: { valued: [] },
  stdbuf: { valued: ['-i', '-o', '-e'] },
  caffeinate: { valued: ['-t', '-w'] },
  corepack: { valued: [] },
};

const ASSIGN = /^[A-Za-z_][A-Za-z0-9_]*=/;

export function programName(word) {
  const base = String(word).split(/[\\/]/).pop().toLowerCase();
  return base.replace(/\.(cmd|exe|bat|ps1)$/, '');
}

function stripWrappers(words) {
  let w = [...words];
  for (let guard = 0; guard < 10; guard++) {
    while (w.length && ASSIGN.test(w[0])) w.shift();
    if (!w.length) return w;
    const prog = programName(w[0]);
    const spec = WRAPPERS[prog];
    if (!spec) return w;
    w.shift();
    let skipPositionals = spec.positionalsToSkip || 0;
    while (w.length) {
      const a = w[0];
      if (a === '--') {
        w.shift();
        break;
      }
      if (prog === 'env' && ASSIGN.test(a)) {
        w.shift();
        continue;
      }
      if (a.startsWith('-') && a.length > 1) {
        w.shift();
        if (spec.valued.includes(a)) w.shift();
        continue;
      }
      if (skipPositionals > 0) {
        w.shift();
        skipPositionals--;
        continue;
      }
      break;
    }
  }
  return w;
}

// Generic option walk. `valued` lists options that consume the next word.
// Returns { positionals, options: Map<name, string[]>, rest } where rest is
// everything after `stopAfter` positionals (or after "--").
function parseArgs(args, { valued = [], stopAfter = Infinity, stopAtDoubleDash = true } = {}) {
  const positionals = [];
  const options = new Map();
  const add = (k, v) => {
    if (!options.has(k)) options.set(k, []);
    options.get(k).push(v);
  };
  let i = 0;
  while (i < args.length) {
    const a = args[i];
    if (a === '--' && stopAtDoubleDash) {
      return { positionals, options, rest: args.slice(i + 1), sawDoubleDash: true };
    }
    if (a.startsWith('--') && a.length > 2) {
      const eq = a.indexOf('=');
      if (eq > -1) {
        add(a.slice(0, eq), a.slice(eq + 1));
        i++;
        continue;
      }
      if (valued.includes(a)) {
        add(a, args[i + 1] ?? '');
        i += 2;
        continue;
      }
      add(a, true);
      i++;
      continue;
    }
    if (a.startsWith('-') && a.length > 1 && !/^-\d/.test(a)) {
      // -rrequirements.txt style or a valued short option
      const short = a.slice(0, 2);
      if (valued.includes(short)) {
        if (a.length > 2) add(short, a.slice(2).replace(/^=/, ''));
        else {
          add(short, args[i + 1] ?? '');
          i++;
        }
        i++;
        continue;
      }
      // Clustered short flags ending in a valued one: pdm add -dG test
      const last = `-${a[a.length - 1]}`;
      if (a.length > 2 && !a.startsWith('--') && valued.includes(last)) {
        add(last, args[i + 1] ?? '');
        i += 2;
        continue;
      }
      add(a, true);
      i++;
      continue;
    }
    positionals.push(a);
    i++;
    if (positionals.length >= stopAfter) return { positionals, options, rest: args.slice(i) };
  }
  return { positionals, options, rest: [] };
}

const opt = (options, ...names) => names.flatMap((n) => options.get(n) || []).filter((v) => typeof v === 'string');
const has = (options, ...names) => names.some((n) => options.has(n));

// ---------- spec parsers ----------

const LOCAL_OR_URL = /^(\.{1,2}([\\/]|$)|[\\/]|~|[A-Za-z]:[\\/]|file:|link:|portal:|workspace:|git\+|git:|github:|gitlab:|bitbucket:|gist:|https?:|ssh:)|:\/\//;

export function parseNpmSpec(raw) {
  const spec = String(raw).trim();
  if (!spec) return { skip: 'empty' };
  if (LOCAL_OR_URL.test(spec)) return { skip: 'local path, URL or git source' };
  if (/\.(tgz|tar\.gz|tar)$/i.test(spec)) return { skip: 'tarball' };
  // npm alias: name@npm:real-name@range
  const alias = /^(@?[^@]+)@npm:(.+)$/.exec(spec);
  if (alias) {
    const real = parseNpmSpec(alias[2]);
    return real.skip ? real : { ...real, alias: alias[1] };
  }
  let name;
  let version = null;
  if (spec.startsWith('@')) {
    const at = spec.indexOf('@', 1);
    name = at === -1 ? spec : spec.slice(0, at);
    if (at !== -1) version = spec.slice(at + 1);
    if (!name.includes('/')) return { skip: 'scope without package name' };
  } else {
    if (/^[^@/]+\/[^@/]+/.test(spec)) return { skip: 'GitHub shorthand (user/repo)' };
    const at = spec.indexOf('@');
    name = at === -1 ? spec : spec.slice(0, at);
    if (at !== -1) version = spec.slice(at + 1);
  }
  name = name.split(/[<>]/)[0];
  if (!isValidNpmName(name)) return { skip: `not a valid npm package name: ${name}` };
  return { name, version };
}

// npm init <x> / npm create <x> / yarn create <x> -> create-<x>
export function initializerPackage(raw) {
  const spec = String(raw);
  if (LOCAL_OR_URL.test(spec)) return null;
  if (spec.startsWith('@')) {
    const [scopePart, ...rest] = spec.split('/');
    const at = scopePart.indexOf('@', 1);
    const scope = at === -1 ? scopePart : scopePart.slice(0, at);
    if (!rest.length) return `${scope}/create${at === -1 ? '' : scopePart.slice(at)}`;
    return `${scope}/create-${rest.join('/')}`;
  }
  if (spec.includes('/')) return null; // user/repo template
  return `create-${spec}`;
}

const PEP508_NAME = /^([A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)\s*(\[[^\]]*\])?\s*(.*)$/s;

export function parsePypiSpec(raw) {
  const spec = String(raw).trim();
  if (!spec) return { skip: 'empty' };
  if (LOCAL_OR_URL.test(spec)) return { skip: 'local path, URL or VCS source' };
  if (/\.(whl|tar\.gz|zip|tar\.bz2|egg)$/i.test(spec)) return { skip: 'local archive' };
  if (/^[^@\s]+\s+@\s+/.test(spec) || /@\s*\S+:\/\//.test(spec)) return { skip: 'direct URL reference' };
  const m = PEP508_NAME.exec(spec);
  if (!m) return { skip: `not a valid Python requirement: ${spec}` };
  let rest = m[3] || '';
  // poetry / uv style "name@^1.2" or "name@latest"
  if (rest.startsWith('@')) rest = rest.slice(1);
  if (rest && !/^[<>=!~;@,\s^*\d]|^latest$/i.test(rest)) return { skip: `not a valid Python requirement: ${spec}` };
  return { name: m[1], version: rest.split(';')[0].trim() || null, extras: m[2] || null };
}

export function parseCrateSpec(raw) {
  const spec = String(raw).trim();
  if (LOCAL_OR_URL.test(spec)) return { skip: 'local path or URL' };
  const m = /^([A-Za-z0-9][A-Za-z0-9_-]*)(?:@(.+))?$/.exec(spec);
  if (!m) return { skip: `not a valid crate spec: ${spec}` };
  return { name: m[1], version: m[2] || null };
}

export function parseGemSpec(raw) {
  const spec = String(raw).trim();
  if (LOCAL_OR_URL.test(spec) || /\.gem$/i.test(spec)) return { skip: 'local gem file or URL' };
  const m = /^([A-Za-z0-9][A-Za-z0-9._-]*)(?::(.+))?$/.exec(spec);
  if (!m) return { skip: `not a valid gem name: ${spec}` };
  return { name: m[1], version: m[2] || null };
}

export function parseGoSpec(raw) {
  const spec = String(raw).trim();
  const at = spec.lastIndexOf('@');
  const path = at > 0 ? spec.slice(0, at) : spec;
  const version = at > 0 ? spec.slice(at + 1) : null;
  if (!path || /^[.\\/~]/.test(path)) return { skip: 'local package' };
  if (version === 'none') return { skip: 'removal (@none)' };
  if (/\.go$/.test(path)) return { skip: 'Go source file' };
  if (/^[A-Za-z]:[\\/]/.test(path)) return { skip: 'local package' };
  return { name: path.replace(/\/\.\.\.$/, ''), version };
}

// ---------- managers ----------

function collect(out, ecosystem, manager, specs, parser, extra = {}) {
  for (const raw of specs) {
    const parsed = parser(raw);
    if (parsed.skip) out.skipped.push({ raw, reason: parsed.skip, manager });
    else out.packages.push({ ecosystem, name: parsed.name, spec: raw, manager, exec: false, cwd: out._cwd, ...extra });
  }
}

const NPM_INSTALL = new Set(['install', 'i', 'in', 'ins', 'inst', 'insta', 'instal', 'isnt', 'isnta', 'isntal', 'isntall', 'add', 'install-test', 'it', 'install-ci-test']);
const NPM_GLOBAL_VALUED = ['--prefix', '-w', '--workspace', '--registry', '--loglevel', '--tag', '--userconfig', '--cache', '--omit', '--include', '--before', '--install-strategy', '--location', '--save-prefix'];

function handleNpm(args, out) {
  const { positionals, options, rest } = parseArgs(args, { valued: NPM_GLOBAL_VALUED, stopAfter: 1 });
  const sub = positionals[0];
  const customRegistry = opt(options, '--registry').some((u) => !/registry\.npmjs\.org/.test(u));
  if (!sub) return;
  if (NPM_INSTALL.has(sub)) {
    const more = parseArgs(rest, { valued: NPM_GLOBAL_VALUED });
    const customHere = customRegistry || opt(more.options, '--registry').some((u) => !/registry\.npmjs\.org/.test(u));
    if (!more.positionals.length) {
      if (sub !== 'add') out.manifestChecks.push({ ecosystem: 'npm', manager: 'npm', cwd: out._cwd });
      return;
    }
    if (customHere) {
      for (const raw of more.positionals) out.skipped.push({ raw, reason: 'custom npm registry', manager: 'npm' });
      return;
    }
    collect(out, 'npm', 'npm', more.positionals, parseNpmSpec);
    return;
  }
  if (sub === 'exec' || sub === 'x') {
    handleNpx(rest, out, 'npm exec');
    return;
  }
  if (sub === 'init' || sub === 'create' || sub === 'innit') {
    const more = parseArgs(rest, { valued: ['-w', '--workspace', '--scope'], stopAfter: 1 });
    const init = more.positionals[0] && initializerPackage(more.positionals[0]);
    if (init) collect(out, 'npm', 'npm', [init], parseNpmSpec, { exec: true });
  }
}

function handleNpx(args, out, manager = 'npx') {
  const parsed = parseArgs(args, { valued: ['-p', '--package', '-c', '--call', '--node-options', '--shell'], stopAfter: 1 });
  const pkgs = opt(parsed.options, '-p', '--package');
  if (pkgs.length) {
    collect(out, 'npm', manager, pkgs, parseNpmSpec, { exec: true });
    return;
  }
  if (has(parsed.options, '-c', '--call')) return;
  const first = parsed.positionals[0] || (parsed.sawDoubleDash ? parsed.rest[0] : undefined);
  if (first) collect(out, 'npm', manager, [first], parseNpmSpec, { exec: true, bin: true });
}

const PNPM_VALUED = ['-C', '--dir', '--filter', '-F', '--registry', '--reporter', '--loglevel', '--store-dir', '--workspace-concurrency', '--config.registry'];

function handlePnpm(args, out) {
  const { positionals, rest } = parseArgs(args, { valued: PNPM_VALUED, stopAfter: 1 });
  const sub = positionals[0];
  if (!sub) return;
  if (sub === 'add' || sub === 'install' || sub === 'i') {
    const more = parseArgs(rest, { valued: PNPM_VALUED.concat(['--save-catalog-name', '--allow-build']) });
    if (!more.positionals.length) {
      if (sub !== 'add') out.manifestChecks.push({ ecosystem: 'npm', manager: 'pnpm', cwd: out._cwd });
      return;
    }
    collect(out, 'npm', 'pnpm', more.positionals, parseNpmSpec);
    return;
  }
  if (sub === 'dlx') return handleDlx(rest, out, 'pnpm dlx');
  if (sub === 'create') {
    const more = parseArgs(rest, { stopAfter: 1 });
    const init = more.positionals[0] && initializerPackage(more.positionals[0]);
    if (init) collect(out, 'npm', 'pnpm', [init], parseNpmSpec, { exec: true });
  }
}

function handleDlx(args, out, manager) {
  const parsed = parseArgs(args, { valued: ['--package', '-p', '--allow-build', '--registry'], stopAfter: 1 });
  const pkgs = opt(parsed.options, '--package', '-p');
  if (pkgs.length) return collect(out, 'npm', manager, pkgs, parseNpmSpec, { exec: true });
  const first = parsed.positionals[0];
  if (first) collect(out, 'npm', manager, [first], parseNpmSpec, { exec: true, bin: true });
}

function handleYarn(args, out) {
  const { positionals, rest } = parseArgs(args, { valued: ['--cwd', '--registry', '--modules-folder', '--cache-folder'], stopAfter: 1 });
  const sub = positionals[0];
  if (!sub || sub === 'install') {
    out.manifestChecks.push({ ecosystem: 'npm', manager: 'yarn', cwd: out._cwd });
    return;
  }
  if (sub === 'add') {
    const more = parseArgs(rest, { valued: ['--cwd'] });
    collect(out, 'npm', 'yarn', more.positionals, parseNpmSpec);
    return;
  }
  if (sub === 'global') {
    const more = parseArgs(rest, { stopAfter: 1 });
    if (more.positionals[0] === 'add') collect(out, 'npm', 'yarn', parseArgs(more.rest).positionals, parseNpmSpec);
    return;
  }
  if (sub === 'dlx') return handleDlx(rest, out, 'yarn dlx');
  if (sub === 'create') {
    const more = parseArgs(rest, { stopAfter: 1 });
    const init = more.positionals[0] && initializerPackage(more.positionals[0]);
    if (init) collect(out, 'npm', 'yarn', [init], parseNpmSpec, { exec: true });
  }
}

function handleBun(args, out) {
  const { positionals, rest } = parseArgs(args, { valued: ['--cwd', '--registry', '-c', '--config'], stopAfter: 1 });
  const sub = positionals[0];
  if (!sub) return;
  if (sub === 'add' || sub === 'a' || sub === 'install' || sub === 'i') {
    const more = parseArgs(rest, { valued: ['--cwd', '--registry'] });
    if (!more.positionals.length) {
      if (sub === 'install' || sub === 'i') out.manifestChecks.push({ ecosystem: 'npm', manager: 'bun', cwd: out._cwd });
      return;
    }
    collect(out, 'npm', 'bun', more.positionals, parseNpmSpec);
    return;
  }
  if (sub === 'x') return handleBunx(rest, out);
  if (sub === 'create' || sub === 'c') {
    const more = parseArgs(rest, { stopAfter: 1 });
    const init = more.positionals[0] && initializerPackage(more.positionals[0]);
    if (init) collect(out, 'npm', 'bun', [init], parseNpmSpec, { exec: true });
  }
}

function handleBunx(args, out) {
  const parsed = parseArgs(args, { valued: ['-p', '--package'], stopAfter: 1 });
  const pkgs = opt(parsed.options, '-p', '--package');
  if (pkgs.length) return collect(out, 'npm', 'bunx', pkgs, parseNpmSpec, { exec: true });
  const first = parsed.positionals[0];
  if (first) collect(out, 'npm', 'bunx', [first], parseNpmSpec, { exec: true, bin: true });
}

const PIP_VALUED = [
  '-r', '--requirement', '-c', '--constraint', '-e', '--editable', '-i', '--index-url', '--extra-index-url',
  '-t', '--target', '--prefix', '--root', '-f', '--find-links', '--trusted-host', '--platform', '--python-version',
  '--implementation', '--abi', '--only-binary', '--no-binary', '--progress-bar', '--src', '--upgrade-strategy',
  '--cache-dir', '--log', '--proxy', '--retries', '--timeout', '--exists-action', '--cert', '--client-cert',
  '-C', '--config-settings', '--report', '--root-user-action', '--python', '--group', '--global-option', '--build-option',
];

function isPypiIndex(url) {
  return /^https?:\/\/(pypi\.org|pypi\.python\.org|files\.pythonhosted\.org)\b/.test(url);
}

function handlePipInstall(args, out, manager) {
  const parsed = parseArgs(args, { valued: PIP_VALUED });
  for (const f of opt(parsed.options, '-r', '--requirement')) out.requirementFiles.push({ path: f, cwd: out._cwd, manager });
  for (const e of opt(parsed.options, '-e', '--editable')) out.skipped.push({ raw: e, reason: 'editable install', manager });
  const index = opt(parsed.options, '-i', '--index-url');
  if (index.some((u) => !isPypiIndex(u))) {
    for (const raw of parsed.positionals) out.skipped.push({ raw, reason: 'custom package index (--index-url)', manager });
    return;
  }
  collect(out, 'pypi', manager, parsed.positionals, parsePypiSpec);
}

function handlePip(args, out, manager = 'pip') {
  const { positionals, rest } = parseArgs(args, { valued: ['--python', '--log', '--proxy', '--cache-dir', '--timeout', '--retries'], stopAfter: 1 });
  if (positionals[0] === 'install') handlePipInstall(rest, out, manager);
}

function handlePython(args, out) {
  // python [-I -u -B ...] -m pip install ...
  let i = 0;
  while (i < args.length && args[i].startsWith('-') && args[i] !== '-m') {
    if (args[i] === '-c') return;
    i++;
  }
  if (args[i] !== '-m') return;
  const mod = args[i + 1];
  const rest = args.slice(i + 2);
  if (mod === 'pip') handlePip(rest, out, 'python -m pip');
  else if (mod === 'pipx') handlePipx(rest, out);
  else if (mod === 'uv') handleUv(rest, out);
}

const UV_VALUED = [
  '--group', '--optional', '-r', '--requirements', '--index', '--default-index', '--index-url', '--extra-index-url', '--extra',
  '--package', '--script', '--rev', '--tag', '--branch', '-m', '--marker', '-p', '--python', '--directory', '--project',
  '--bounds', '--config-file', '--cache-dir', '--color', '--from', '--with', '--with-requirements', '--with-editable', '-w',
  '--constraints', '-c', '--overrides', '--find-links', '-f', '--index-strategy', '--keyring-provider', '--resolution',
  '--prerelease', '--exclude-newer', '--link-mode', '--refresh-package', '--reinstall-package', '--upgrade-package', '-P',
];

function handleUv(args, out) {
  const { positionals, rest } = parseArgs(args, { valued: ['--directory', '--project', '--config-file', '--cache-dir', '--color'], stopAfter: 1 });
  const sub = positionals[0];
  if (!sub) return;
  if (sub === 'add') {
    const parsed = parseArgs(rest, { valued: UV_VALUED });
    for (const f of opt(parsed.options, '-r', '--requirements')) out.requirementFiles.push({ path: f, cwd: out._cwd, manager: 'uv add' });
    const idx = opt(parsed.options, '--index', '--default-index', '--index-url');
    if (idx.some((u) => !isPypiIndex(u.replace(/^[^=]+=/, '')))) {
      for (const raw of parsed.positionals) out.skipped.push({ raw, reason: 'custom package index', manager: 'uv add' });
      return;
    }
    collect(out, 'pypi', 'uv add', parsed.positionals, parsePypiSpec);
    return;
  }
  if (sub === 'pip') {
    const more = parseArgs(rest, { stopAfter: 1 });
    if (more.positionals[0] === 'install') handlePipInstall(more.rest, out, 'uv pip install');
    return;
  }
  if (sub === 'tool') {
    const more = parseArgs(rest, { stopAfter: 1 });
    if (more.positionals[0] === 'run') handleUvx(more.rest, out, 'uv tool run');
    else if (more.positionals[0] === 'install') {
      const parsed = parseArgs(more.rest, { valued: UV_VALUED });
      collect(out, 'pypi', 'uv tool install', [...parsed.positionals, ...opt(parsed.options, '--with', '-w')], parsePypiSpec, { exec: true });
    }
    return;
  }
  if (sub === 'sync') out.manifestChecks.push({ ecosystem: 'pypi', manager: 'uv sync', cwd: out._cwd });
}

function handleUvx(args, out, manager = 'uvx') {
  const parsed = parseArgs(args, { valued: UV_VALUED, stopAfter: 1 });
  const from = opt(parsed.options, '--from');
  const withs = opt(parsed.options, '--with', '-w');
  const specs = [...from, ...withs];
  if (!from.length && parsed.positionals[0]) specs.unshift(parsed.positionals[0]);
  collect(out, 'pypi', manager, specs, parsePypiSpec, { exec: true });
}

function handlePipx(args, out) {
  const { positionals, rest } = parseArgs(args, { stopAfter: 1 });
  const sub = positionals[0];
  const valued = ['--python', '--pip-args', '--suffix', '--index-url', '-i', '--spec', '--preinstall', '--backend'];
  if (sub === 'install') {
    const parsed = parseArgs(rest, { valued });
    const specs = opt(parsed.options, '--spec').length ? opt(parsed.options, '--spec') : parsed.positionals;
    collect(out, 'pypi', 'pipx install', specs, parsePypiSpec, { exec: true });
  } else if (sub === 'run') {
    const parsed = parseArgs(rest, { valued, stopAfter: 1 });
    const spec = opt(parsed.options, '--spec');
    collect(out, 'pypi', 'pipx run', spec.length ? spec : parsed.positionals.slice(0, 1), parsePypiSpec, { exec: true });
  } else if (sub === 'inject') {
    const parsed = parseArgs(rest, { valued });
    collect(out, 'pypi', 'pipx inject', parsed.positionals.slice(1), parsePypiSpec);
  }
}

function handlePoetry(args, out) {
  const valued = ['-G', '--group', '-E', '--extras', '--python', '--platform', '--source', '--markers', '-C', '--directory', '-P', '--project'];
  const { positionals, rest, options } = parseArgs(args, { valued, stopAfter: 1 });
  const sub = positionals[0];
  if (sub === 'add') {
    const parsed = parseArgs(rest, { valued });
    if (opt(parsed.options, '--source').length || opt(options, '--source').length) {
      for (const raw of parsed.positionals) out.skipped.push({ raw, reason: 'custom poetry source', manager: 'poetry' });
      return;
    }
    collect(out, 'pypi', 'poetry add', parsed.positionals, parsePypiSpec);
  } else if (sub === 'install') {
    out.manifestChecks.push({ ecosystem: 'pypi', manager: 'poetry install', cwd: out._cwd });
  }
}

function handlePdm(args, out) {
  const valued = ['-G', '--group', '-p', '--project', '-e', '--editable', '-L', '--lockfile', '--save-strategy', '--update-strategy'];
  const { positionals, rest } = parseArgs(args, { valued, stopAfter: 1 });
  const sub = positionals[0];
  if (sub === 'add') {
    const parsed = parseArgs(rest, { valued });
    for (const e of opt(parsed.options, '-e', '--editable')) out.skipped.push({ raw: e, reason: 'editable install', manager: 'pdm' });
    collect(out, 'pypi', 'pdm add', parsed.positionals, parsePypiSpec);
  } else if (sub === 'install' || sub === 'sync') {
    out.manifestChecks.push({ ecosystem: 'pypi', manager: `pdm ${sub}`, cwd: out._cwd });
  }
}

function handleCargo(args, out) {
  let a = args;
  while (a.length && a[0].startsWith('+')) a = a.slice(1); // toolchain
  const { positionals, rest } = parseArgs(a, { valued: ['--manifest-path', '--config', '-Z', '--color'], stopAfter: 1 });
  const sub = positionals[0];
  const valued = [
    '-F', '--features', '--rename', '--registry', '--path', '--git', '--branch', '--tag', '--rev', '-p', '--package',
    '--manifest-path', '--target', '--version', '--vers', '--root', '--index', '--bin', '--example', '-j', '--jobs',
    '--target-dir', '--profile', '--lockfile-path', '--config', '--color',
  ];
  if (sub !== 'add' && sub !== 'install') return;
  const parsed = parseArgs(rest, { valued });
  const manager = `cargo ${sub}`;
  if (opt(parsed.options, '--path', '--git').length) {
    for (const raw of parsed.positionals) out.skipped.push({ raw, reason: 'path or git source', manager });
    return;
  }
  if (opt(parsed.options, '--registry', '--index').length) {
    for (const raw of parsed.positionals) out.skipped.push({ raw, reason: 'custom registry', manager });
    return;
  }
  collect(out, 'crates', manager, parsed.positionals, parseCrateSpec, { exec: sub === 'install' });
}

function handleGo(args, out) {
  const { positionals, rest } = parseArgs(args, { stopAfter: 1 });
  const sub = positionals[0];
  if (sub === 'get' || sub === 'install') {
    const parsed = parseArgs(rest, { valued: ['-modfile', '-o', '-p', '-tags', '-ldflags', '-gcflags', '-mod'] });
    collect(out, 'go', `go ${sub}`, parsed.positionals, parseGoSpec, { exec: sub === 'install' });
  } else if (sub === 'run') {
    const parsed = parseArgs(rest, { valued: ['-modfile', '-tags', '-ldflags', '-gcflags', '-mod', '-exec'], stopAfter: 1 });
    const first = parsed.positionals[0];
    if (first && first.includes('@') && !/\.go$/.test(first)) collect(out, 'go', 'go run', [first], parseGoSpec, { exec: true });
  }
}

function handleGem(args, out) {
  const { positionals, rest } = parseArgs(args, { stopAfter: 1 });
  if (positionals[0] !== 'install') return;
  const valued = ['-v', '--version', '-i', '--install-dir', '-n', '--bindir', '-s', '--source', '--platform', '-P', '--trust-policy', '--document', '-g', '--file', '--build-root', '--bulk-threshold', '-p', '--http-proxy'];
  const parsed = parseArgs(rest, { valued });
  if (opt(parsed.options, '-s', '--source').some((u) => !/rubygems\.org/.test(u))) {
    for (const raw of parsed.positionals) out.skipped.push({ raw, reason: 'custom gem source', manager: 'gem' });
    return;
  }
  collect(out, 'rubygems', 'gem install', parsed.positionals, parseGemSpec, { exec: true });
}

function handleBundle(args, out) {
  const { positionals, rest } = parseArgs(args, { valued: ['--gemfile'], stopAfter: 1 });
  const sub = positionals[0];
  if (sub === 'add') {
    const valued = ['-v', '--version', '-g', '--group', '-s', '--source', '-r', '--require', '--path', '--git', '--github', '-b', '--branch', '--ref', '--glob'];
    const parsed = parseArgs(rest, { valued });
    if (opt(parsed.options, '--path', '--git', '--github').length) {
      for (const raw of parsed.positionals) out.skipped.push({ raw, reason: 'path or git source', manager: 'bundle add' });
      return;
    }
    if (opt(parsed.options, '-s', '--source').some((u) => !/rubygems\.org/.test(u))) {
      for (const raw of parsed.positionals) out.skipped.push({ raw, reason: 'custom gem source', manager: 'bundle add' });
      return;
    }
    collect(out, 'rubygems', 'bundle add', parsed.positionals, parseGemSpec);
  } else if (sub === 'install') {
    out.manifestChecks.push({ ecosystem: 'rubygems', manager: 'bundle install', cwd: out._cwd });
  }
}

const HANDLERS = {
  npm: handleNpm,
  npx: handleNpx,
  pnpm: handlePnpm,
  pnpx: (a, o) => handleDlx(a, o, 'pnpx'),
  yarn: handleYarn,
  bun: handleBun,
  bunx: handleBunx,
  pip: handlePip,
  uv: handleUv,
  uvx: handleUvx,
  pipx: handlePipx,
  poetry: handlePoetry,
  pdm: handlePdm,
  cargo: handleCargo,
  go: handleGo,
  gem: handleGem,
  bundle: handleBundle,
  bundler: handleBundle,
};

function handlerFor(prog) {
  if (HANDLERS[prog]) return HANDLERS[prog];
  if (/^pip\d+(\.\d+)?$/.test(prog)) return handlePip;
  if (/^(python|python\d+(\.\d+)?|py|pypy\d*)$/.test(prog)) return handlePython;
  return null;
}

function joinCwd(cwd, dir) {
  if (!dir || dir === '-') return cwd;
  if (/^([\\/]|[A-Za-z]:[\\/]|~)/.test(dir)) return dir;
  return cwd ? `${cwd}/${dir}` : dir;
}

// Quick prefilter so the hook stays cheap for the vast majority of commands.
export const INSTALL_HINT = /\b(npm|npx|pnpm|pnpx|yarn|bunx?|pip\d*(\.\d+)?|python|py|pypy|uvx?|pipx|poetry|pdm|cargo|go|gem|bundler?|corepack)\b/;

export function parseCommand(command, { depth = 0 } = {}) {
  const out = { packages: [], requirementFiles: [], manifestChecks: [], skipped: [], _cwd: '' };
  if (!command || typeof command !== 'string' || !INSTALL_HINT.test(command)) {
    delete out._cwd;
    return out;
  }
  const { tokens, subshells } = tokenize(command);
  const cwdStack = [];
  for (const words of splitCommands(tokens)) {
    if (words.group === 'open') {
      cwdStack.push(out._cwd);
      continue;
    }
    if (words.group === 'close') {
      if (cwdStack.length) out._cwd = cwdStack.pop();
      continue;
    }
    const w = stripWrappers(words);
    if (!w.length) continue;
    const prog = programName(w[0]);
    if (prog === 'cd' || prog === 'pushd') {
      const dir = w.slice(1).find((x) => !x.startsWith('-'));
      out._cwd = joinCwd(out._cwd, dir);
      continue;
    }
    const handler = handlerFor(prog);
    if (handler) handler(w.slice(1), out);
  }
  if (depth < 3) {
    for (const sub of subshells) {
      const inner = parseCommand(sub, { depth: depth + 1 });
      out.packages.push(...inner.packages);
      out.requirementFiles.push(...inner.requirementFiles);
      out.manifestChecks.push(...inner.manifestChecks);
      out.skipped.push(...inner.skipped);
    }
  }
  delete out._cwd;
  return out;
}
