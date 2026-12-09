// Builds bench/dataset.json: real crashes whose guilty commit is already proven.
// Label source: "<sha> is the first bad commit" output from `git bisect`, pasted into the GitHub issue.
// Each case: the issue's Python traceback (frames that exist in the repo) and a 20-commit "deploy"
// that ends at the bad commit. Read-only GitHub API calls, cached in bench/.cache.
//
// Usage: node bench/collect.mjs [maxCases=150]
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createHash } from 'node:crypto';
import { mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';

const run = promisify(execFile);
const HERE = new URL('.', import.meta.url).pathname;
const CACHE = `${HERE}.cache/`;
mkdirSync(CACHE, { recursive: true });
const MAX = Number(process.argv[2] || 150);
const DEPLOY = 20, PER_REPO = 6, MIN_STARS = 100;

async function api(path) {
  const key = CACHE + createHash('sha1').update(path).digest('hex') + '.json';
  if (existsSync(key)) return JSON.parse(readFileSync(key, 'utf8'));
  for (let i = 0; i < 3; i++) {
    try {
      const { stdout } = await run('gh', ['api', '-X', 'GET', path], { maxBuffer: 1 << 28 });
      writeFileSync(key, stdout);
      return JSON.parse(stdout);
    } catch (e) {
      const msg = String(e.stderr || e.message);
      if (/HTTP (404|409|422|451)/.test(msg)) { writeFileSync(key, 'null'); return null; }
      await new Promise((r) => setTimeout(r, /rate limit/i.test(msg) ? 61_000 : 1500 * (i + 1)));
    }
  }
  return null;
}

const BAD = /\b([0-9a-f]{7,40}) is the first bad commit/i;

// The last complete traceback in a text, innermost frame last.
export function parseTraceback(text) {
  const blocks = String(text).split(/Traceback \(most recent call last\):?/).slice(1);
  let best = [];
  for (const b of blocks) {
    const frames = [];
    for (const line of b.split('\n')) {
      const m = /^\W*File "([^"]+)", line (\d+)(?:, in (.+?))?\s*$/.exec(line);
      if (m) frames.push({ file: m[1], line: Number(m[2]), function: m[3] && m[3] !== '<module>' ? m[3].trim() : null });
      else if (frames.length && /^\W*[A-Za-z_.]*(Error|Exception|Warning|Interrupt|Exit)\b/.test(line)) break;
    }
    if (frames.length) best = frames;
  }
  return best;
}

// Map a traceback path to a repo file: the longest path suffix (2+ segments) that exists in the tree.
export function toRepoPath(file, tree) {
  const seg = file.replace(/\\/g, '/').split('/').filter(Boolean);
  for (let i = 0; i <= seg.length - 2; i++) {
    const s = seg.slice(i).join('/');
    if (tree.has(s)) return s;
    for (const root of ['src/', 'python/', 'lib/', 'py-polars/src/', 'py-polars/']) if (tree.has(root + s)) return root + s;
  }
  return null;
}

async function pool(items, n, fn) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k], k); } }));
  return out;
}

async function search() {
  const seen = new Map();
  const qs = [];
  for (const y of ['<2019', '2019..2020', '2021..2022', '2023..2024', '>2024']) {
    const range = y.includes('..') ? `created:${y.split('..')[0]}-01-01..${y.split('..')[1]}-12-31` : `created:${y[0]}${y.slice(1)}-${y[0] === '<' ? '01-01' : '12-31'}`;
    qs.push(`"first bad commit" Traceback is:issue is:public ${range}`);
  }
  for (const q of qs) for (let p = 1; p <= 5; p++) {
    const r = await api(`search/issues?q=${encodeURIComponent(q)}&per_page=100&page=${p}`);
    for (const it of r?.items || []) seen.set(it.url, it);
    if (!r || r.items.length < 100) break;
    await new Promise((s) => setTimeout(s, 2200));
  }
  return [...seen.values()];
}

async function build(issue) {
  const repo = issue.repository_url.split('/repos/')[1];
  let text = issue.body || '';
  let sha = BAD.exec(text)?.[1];
  const comments = issue.comments ? (await api(`repos/${repo}/issues/${issue.number}/comments?per_page=100`)) || [] : [];
  if (!sha) for (const c of comments) { const m = BAD.exec(c.body || ''); if (m) { sha = m[1]; break; } }
  if (!sha) return { skip: 'no-sha' };
  let raw = parseTraceback(text);
  if (!raw.length) for (const c of comments) { raw = parseTraceback(c.body); if (raw.length) break; }
  if (!raw.length) return { skip: 'no-traceback' };
  const info = await api(`repos/${repo}`);
  if (!info || info.stargazers_count < MIN_STARS || info.fork) return { skip: 'small-repo' };
  const list = await api(`repos/${repo}/commits?sha=${sha}&per_page=${DEPLOY}`);
  if (!list || list.length < DEPLOY || !list[0].sha.startsWith(sha.slice(0, 7))) return { skip: 'no-commit' };
  const tree = await api(`repos/${repo}/git/trees/${list[0].commit.tree.sha}?recursive=1`);
  if (!tree) return { skip: 'no-tree' };
  const paths = new Set(tree.tree.filter((t) => t.type === 'blob').map((t) => t.path));
  const frames = raw.map((f) => ({ ...f, file: toRepoPath(f.file, paths) })).filter((f) => f.file);
  if (!frames.length) return { skip: 'no-repo-frames' };
  const commits = (await pool(list, 5, (c) => api(`repos/${repo}/commits/${c.sha}`))).filter(Boolean);
  if (commits.length < DEPLOY || !commits[0].files?.length) return { skip: 'no-files' };
  return { case: {
    id: `${repo}#${issue.number}`, repo, url: issue.html_url, guilty: list[0].sha, frames,
    split: parseInt(createHash('sha1').update(repo).digest('hex').slice(0, 4), 16) % 2 ? 'test' : 'dev',
    commits: commits.map((c) => ({ sha: c.sha, message: c.commit.message.split('\n')[0].slice(0, 200),
      files: (c.files || []).map((f) => ({ path: f.filename, additions: f.additions, deletions: f.deletions })) })),
  } };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const issues = await search();
  console.error('issues found', issues.length);
  const cases = [], skips = {}, perRepo = {}, seen = new Set();
  // Stable pseudo-random order so one busy repo or year does not fill the set.
  issues.sort((a, b) => createHash('sha1').update(a.url).digest('hex').localeCompare(createHash('sha1').update(b.url).digest('hex')));
  for (let i = 0; i < issues.length && cases.length < MAX; i += 4) {
    for (const r of await pool(issues.slice(i, i + 4), 4, (x) => build(x).catch((e) => ({ skip: 'error ' + e.message.slice(0, 60) })))) {
      if (r.skip) { skips[r.skip] = (skips[r.skip] || 0) + 1; continue; }
      const c = r.case, key = c.repo + c.guilty;
      if (seen.has(key)) { skips.duplicate = (skips.duplicate || 0) + 1; continue; }
      if ((perRepo[c.repo] = (perRepo[c.repo] || 0) + 1) > PER_REPO) { skips['repo-cap'] = (skips['repo-cap'] || 0) + 1; continue; }
      seen.add(key); cases.push(c);
    }
    if (i % 40 === 0) console.error(i, 'issues read,', cases.length, 'cases', JSON.stringify(skips));
  }
  cases.sort((a, b) => a.id.localeCompare(b.id));
  writeFileSync(`${HERE}dataset.json`, JSON.stringify({ builtAt: new Date().toISOString().slice(0, 10), deploySize: DEPLOY, issuesFound: issues.length, skips, cases }, null, 1));
  console.error('done', cases.length, 'cases', JSON.stringify(skips));
}
