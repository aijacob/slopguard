// GitHub Action entry point. Runs `slopguard diff` against the pull request
// base, writes annotations and a job summary, and keeps one PR comment up to
// date. Uses only the Node standard library and the runner's git.
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { createCache } from '../src/cache.js';
import { checkTargets } from '../src/checks.js';
import { collectDiffTargets } from '../src/cli.js';
import { loadConfig } from '../src/config.js';
import { gitRefExists } from '../src/git.js';

export const MARKER = '<!-- slopguard-report -->';
const env = process.env;

export function escapeData(s) {
  return String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}
export function escapeProperty(s) {
  return escapeData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
}

export function annotations(outcome) {
  const lines = [];
  for (const r of outcome.results) {
    if (r.decision === 'allow') continue;
    const level = r.decision === 'deny' ? 'error' : 'warning';
    const title = `title=${escapeProperty(`slopguard: ${r.target.ecosystem}:${r.target.name}`)}`;
    const message = escapeData(r.reasons.map((x) => x.message).join('\n'));
    const places = (r.target.occurrences || [r.target]).filter((o) => o.file);
    if (!places.length) lines.push(`::${level} ${title}::${message}`);
    for (const o of places) {
      const props = [`file=${escapeProperty(o.file)}`];
      if (o.line) props.push(`line=${o.line}`);
      props.push(title);
      lines.push(`::${level} ${props.join(',')}::${message}`);
    }
  }
  return lines;
}

function mdEscape(s) {
  return String(s).replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

export function markdown(outcome, { base, failOn }) {
  const flagged = outcome.results.filter((r) => r.decision !== 'allow');
  const checked = outcome.results.length;
  const head = `${MARKER}\n### slopguard\n`;
  if (!flagged.length) {
    return `${head}\nChecked ${checked} dependenc${checked === 1 ? 'y' : 'ies'} added since \`${base.slice(0, 12)}\`. Nothing to flag.\n`;
  }
  const rows = flagged.map((r) => {
    const where = r.target.file ? `\`${r.target.file}${r.target.line ? `:${r.target.line}` : ''}\`` : '';
    const verdict = r.decision === 'deny' ? '**deny**' : 'ask';
    return `| ${verdict} | \`${r.target.ecosystem}:${mdEscape(r.target.name)}\` | ${where} | ${mdEscape(r.reasons.map((x) => x.message).join(' '))} |`;
  });
  const denies = flagged.filter((r) => r.decision === 'deny').length;
  return [
    head,
    `Checked ${checked} dependenc${checked === 1 ? 'y' : 'ies'} added since \`${base.slice(0, 12)}\`: ${denies} denied, ${flagged.length - denies} need a human look.`,
    '',
    '| Result | Package | Where | Why |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
    `<sub>"deny" means the package does not exist on its registry (likely hallucinated) or is blocklisted. "ask" means it exists but is new, unpopular, deprecated, yanked, runs install scripts or looks like a typosquat. This job fails on: ${failOn}.</sub>`,
    '',
  ].join('\n');
}

async function gh(method, path, body) {
  const api = env.GITHUB_API_URL || 'https://api.github.com';
  const res = await fetch(`${api}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${env.SLOPGUARD_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'slopguard-action',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.status === 204 ? null : res.json();
}

export async function upsertComment(repo, number, body, { hasFindings }) {
  let existing = null;
  for (let page = 1; page <= 10 && !existing; page++) {
    const comments = await gh('GET', `/repos/${repo}/issues/${number}/comments?per_page=100&page=${page}`);
    existing = comments.find((c) => typeof c.body === 'string' && c.body.includes(MARKER)) || null;
    if (comments.length < 100) break;
  }
  if (existing) return gh('PATCH', `/repos/${repo}/issues/comments/${existing.id}`, { body });
  // A clean PR with no earlier report gets no comment at all.
  if (!hasFindings) return null;
  return gh('POST', `/repos/${repo}/issues/${number}/comments`, { body });
}

function ensureRef(cwd, ref) {
  if (gitRefExists(cwd, ref)) return true;
  try {
    execFileSync('git', ['-C', cwd, 'fetch', '--no-tags', '--depth=1', 'origin', ref], { stdio: 'ignore', timeout: 60000 });
  } catch {
    return false;
  }
  return gitRefExists(cwd, ref);
}

function setOutput(key, value) {
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${key}=${value}\n`);
}

export async function run() {
  const workspace = env.GITHUB_WORKSPACE || process.cwd();
  const root = resolve(workspace, env.SLOPGUARD_PATH || '.');
  const failOn = ['deny', 'ask', 'never'].includes(env.SLOPGUARD_FAIL_ON) ? env.SLOPGUARD_FAIL_ON : 'deny';
  let event = {};
  try {
    event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
  } catch {
    event = {};
  }
  const pr = event.pull_request;
  const base = env.SLOPGUARD_BASE || (pr && pr.base && pr.base.sha);
  if (!base) {
    console.log('::warning title=slopguard::No pull request base found. Run this action on pull_request events or set the "base" input.');
    setOutput('decision', 'allow');
    setOutput('findings', '0');
    return 0;
  }
  if (!ensureRef(workspace, base)) {
    console.log(`::error title=slopguard::Could not find or fetch the base commit ${base}. Use actions/checkout with fetch-depth: 0, or check the token can read the repository.`);
    return 1;
  }

  // Annotation paths must be relative to the repository root.
  const targets = (await collectDiffTargets(root, base)).map((t) => ({
    ...t,
    file: relative(workspace, resolve(root, t.file)).split('\\').join('/'),
  }));
  const { config, warnings } = loadConfig(root);
  const outcome = await checkTargets(targets, { config, cache: createCache() });
  for (const w of [...warnings, ...outcome.warnings]) console.log(`::warning title=slopguard::${escapeData(w)}`);
  for (const line of annotations(outcome)) console.log(line);

  const flagged = outcome.results.filter((r) => r.decision !== 'allow').length;
  const body = markdown(outcome, { base, failOn });
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, `${body}\n`);
  console.log(`slopguard: ${targets.length} added dependencies checked, decision ${outcome.decision}`);
  setOutput('decision', outcome.decision);
  setOutput('findings', String(flagged));

  if (env.SLOPGUARD_COMMENT !== 'false' && pr && env.GITHUB_REPOSITORY && env.SLOPGUARD_TOKEN) {
    try {
      await upsertComment(env.GITHUB_REPOSITORY, pr.number, body, { hasFindings: flagged > 0 });
    } catch (err) {
      // Fork PRs get a read-only token; the annotations and summary still show.
      console.log(`::warning title=slopguard::Could not post the PR comment (${escapeData(err.message)}). Grant "pull-requests: write", or set comment: false.`);
    }
  }

  if (failOn === 'never') return 0;
  if (outcome.decision === 'deny') return 1;
  if (failOn === 'ask' && outcome.decision === 'ask') return 1;
  return 0;
}

if (process.argv[1] && /[\\/]action[\\/]run\.mjs$/.test(process.argv[1])) {
  run().then(
    (code) => {
      process.exitCode = code;
    },
    (err) => {
      console.log(`::error title=slopguard::${escapeData(err && err.stack ? err.stack : err)}`);
      process.exitCode = 1;
    },
  );
}
