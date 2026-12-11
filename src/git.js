import { execFileSync } from 'node:child_process';

function git(cwd, args) {
  try {
    return execFileSync('git', ['-C', cwd, ...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
      windowsHide: true,
      maxBuffer: 64 * 1024 * 1024,
    });
  } catch {
    return null;
  }
}

// Contents of a file at a ref, relative to cwd. null when not tracked, not a
// repository, or git is not installed.
export function gitShow(cwd, ref, relPath) {
  const rel = relPath.replace(/\\/g, '/');
  return git(cwd, ['show', `${ref}:./${rel}`]);
}

export function gitRoot(cwd) {
  const out = git(cwd, ['rev-parse', '--show-toplevel']);
  return out ? out.trim() : null;
}

export function gitLsFiles(cwd) {
  const out = git(cwd, ['ls-files', '-z', '--cached', '--others', '--exclude-standard']);
  return out === null ? null : out.split('\0').filter(Boolean);
}

export function gitRefExists(cwd, ref) {
  return git(cwd, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`]) !== null;
}

export function gitChangedFiles(cwd, base) {
  const out = git(cwd, ['diff', '--name-only', '-z', base]);
  const untracked = git(cwd, ['ls-files', '-z', '--others', '--exclude-standard']);
  if (out === null) return null;
  return [...new Set([...out.split('\0'), ...(untracked || '').split('\0')].filter(Boolean))];
}
