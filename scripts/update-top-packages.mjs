#!/usr/bin/env node
// Regenerates data/top-<ecosystem>.json from documented public sources.
// Usage: node scripts/update-top-packages.mjs [npm|pypi|crates|rubygems ...]
// See data/SOURCES.md for what each source is and why it was chosen.

import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { ROOT, USER_AGENT } from '../src/constants.js';

const LIMIT = 5000;
const headers = { 'User-Agent': USER_AGENT };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(url, as = 'json') {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  if (as === 'json') return res.json();
  if (as === 'buffer') return Buffer.from(await res.arrayBuffer());
  return res.text();
}

// Minimal tar reader: returns the text of the first entry whose path ends with `suffix`.
function tarEntry(buf, suffix) {
  let off = 0;
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break;
    const name = header.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
    const prefix = header.subarray(345, 500).toString('utf8').replace(/\0.*$/s, '');
    const size = parseInt(header.subarray(124, 136).toString('utf8').replace(/\0.*$/s, '').trim(), 8) || 0;
    const path = prefix ? `${prefix}/${name}` : name;
    const start = off + 512;
    if (path.endsWith(suffix)) return buf.subarray(start, start + size).toString('utf8');
    off = start + Math.ceil(size / 512) * 512;
  }
  return null;
}

async function npm() {
  const meta = await get('https://registry.npmjs.org/npm-high-impact/latest');
  const tgz = await get(meta.dist.tarball, 'buffer');
  const js = tarEntry(gunzipSync(tgz), 'lib/top-download.js');
  if (!js) throw new Error('lib/top-download.js not found in npm-high-impact tarball');
  const names = [...js.matchAll(/'((?:[^'\\]|\\.)+)'/g)].map((m) => m[1]).slice(0, LIMIT);
  return {
    names,
    source: `npm-high-impact@${meta.version} lib/top-download.js (npm packages sorted by downloads, by Titus Wormer)`,
    url: meta.dist.tarball,
  };
}

async function pypi() {
  const url = 'https://hugovk.dev/top-pypi-packages/top-pypi-packages.min.json';
  const data = await get(url);
  return {
    names: data.rows.slice(0, LIMIT).map((r) => r.project),
    source: `top-pypi-packages by Hugo van Kemenade, last_update ${data.last_update} (monthly dump of the most-downloaded PyPI packages; data source: ${data.source})`,
    url,
  };
}

async function crates() {
  const names = [];
  // crates.io asks automated clients to send a User-Agent and avoid bulk load;
  // page slowly (about one request per second).
  for (let page = 1; names.length < LIMIT; page++) {
    const url = `https://crates.io/api/v1/crates?sort=downloads&per_page=100&page=${page}`;
    const data = await get(url);
    if (!data.crates || !data.crates.length) break;
    names.push(...data.crates.map((c) => c.name));
    process.stderr.write(`crates: ${names.length}\r`);
    await sleep(1100);
  }
  process.stderr.write('\n');
  return {
    names: names.slice(0, LIMIT),
    source: 'crates.io API /api/v1/crates?sort=downloads (all-time downloads)',
    url: 'https://crates.io/api/v1/crates?sort=downloads&per_page=100',
  };
}

async function rubygems() {
  const names = [];
  // rubygems.org publishes no top-N API; the official stats page lists the
  // 100 most downloaded gems (10 pages of 10).
  for (let page = 1; page <= 20; page++) {
    const html = await get(`https://rubygems.org/stats?page=${page}`, 'text');
    const found = [...html.matchAll(/<h3[^>]*>\s*<a[^>]*href="\/gems\/([^"]+)"/g)].map((m) => decodeURIComponent(m[1]));
    if (!found.length) break;
    names.push(...found);
    await sleep(500);
  }
  return {
    names: [...new Set(names)],
    source: 'rubygems.org/stats (official most-downloaded list; only the top 100 are published)',
    url: 'https://rubygems.org/stats',
  };
}

const SOURCES = { npm, pypi, crates, rubygems };

const wanted = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(SOURCES);
for (const eco of wanted) {
  if (!SOURCES[eco]) {
    console.error(`unknown ecosystem ${eco}; choose from ${Object.keys(SOURCES).join(', ')}`);
    process.exit(2);
  }
  const { names, source, url } = await SOURCES[eco]();
  if (names.length < 50) throw new Error(`${eco}: only ${names.length} names; refusing to overwrite`);
  const file = join(ROOT, 'data', `top-${eco}.json`);
  const body = { ecosystem: eco, generated: new Date().toISOString().slice(0, 10), source, url, count: names.length, names };
  writeFileSync(file, `${JSON.stringify(body, null, 0)}\n`);
  console.log(`${eco}: wrote ${names.length} names to data/top-${eco}.json`);
}
