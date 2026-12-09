// Release Guardian suspect ranking (Codegeist 2026).
// Code ranks the suspects. The LLM only explains the result, so every rank
// comes with the reasons that produced it and can be checked by hand.
//
// error:  { firstSeen: ISO string, frames: [{ file, function?, inApp? }] }
//         Frames are in Sentry order: the crashing frame is LAST.
// deploy: { at: ISO string, commits: [{ sha, author?, message?, files: [{ path, additions?, deletions? }] }] }
//
// rank() returns { verdict, confidence, suspects: [{ sha, author, score, reasons }] }.

const PREFIXES = [/^app:\/\/\//, /^webpack:\/\/\/?/, /^file:\/\//, /^~\//, /^\.\//, /^\/+/];

export function normalisePath(p) {
  let s = String(p || '').trim().replace(/\\/g, '/');
  for (const re of PREFIXES) s = s.replace(re, '');
  return s.split('?')[0].toLowerCase();
}

function segments(p) {
  return normalisePath(p).split('/').filter(Boolean);
}

// True when one path ends with the other, compared by whole segments.
// Needs at least 2 shared segments (or the whole shorter path) so that
// "index.js" alone never matches every index.js in the repo.
export function samePath(a, b) {
  const x = segments(a), y = segments(b);
  if (!x.length || !y.length) return false;
  const n = Math.min(x.length, y.length);
  const need = Math.min(2, n);
  let shared = 0;
  while (shared < n && x[x.length - 1 - shared] === y[y.length - 1 - shared]) shared++;
  return shared >= need && (shared === n || shared >= 2);
}

function sameDir(a, b) {
  const x = segments(a).slice(0, -1), y = segments(b).slice(0, -1);
  if (x.length < 1 || y.length < 1) return false;
  return samePath(x.join('/') + '/_', y.join('/') + '/_');
}

// Folders that say nothing about what the code is for, so sharing one is not a match.
const GENERIC = new Set(['src', 'lib', 'app', 'apps', 'packages', 'services', 'source']);
const MIN_NEARNESS = 0.3;

// How close two files are by folder: 1 = same folder, lower = same package, 0 = unrelated.
function nearness(a, b) {
  if (sameDir(a, b)) return 1;
  const x = segments(a).slice(0, -1), y = segments(b).slice(0, -1);
  let best = 0;
  for (let i = 0; i < x.length; i++) for (let j = 0; j < y.length; j++) {
    let n = 0;
    while (i + n < x.length && j + n < y.length && x[i + n] === y[j + n]) n++;
    if (n > best && x.slice(i, i + n).some((d) => !GENERIC.has(d))) best = n;
  }
  const near = best / Math.max(x.length, y.length, 1);
  return near >= MIN_NEARNESS ? near : 0;
}

// Words too common in file and function names to link a commit message to a crash.
const COMMON = new Set(['init', 'main', 'core', 'utils', 'base', 'index', 'test', 'tests', 'python', 'run', 'call', 'update', 'model', 'models']);
const words = (text) => String(text || '').split(/[^a-z0-9]+/i).filter((w) => w.length > 3 && !COMMON.has(w.toLowerCase()));

// File and function names from the stack that the commit message mentions, crashing frame first.
function mentions(message, frames) {
  const said = new Set(words(message).map((w) => w.toLowerCase()));
  const found = new Map();
  for (const f of [...frames].reverse()) {
    const stem = segments(f.file).at(-1)?.replace(/\.[^.]+$/, '');
    for (const w of [...words(f.function), ...words(stem)]) if (said.has(w.toLowerCase())) found.set(w.toLowerCase(), found.get(w.toLowerCase()) ?? w);
  }
  return [...found.values()];
}

// Tuned on the dev repos in bench/ only (see bench/RESULTS.md).
const WEIGHT = { file: 1, dir: 0.3, name: 0.1, others: 0.25, size: 0.1, merge: 0.5 };

function scoreCommit(commit, frames) {
  const files = (commit.files || []).map((f) => f.path).filter(Boolean);
  const hits = [];
  // Distance 0 = the crashing frame. Nearer frames weigh more.
  // Walk from the crashing frame outwards, so the strongest match claims a file first.
  [...frames].reverse().forEach((frame, dist) => {
    const w = 1 / (1 + dist);
    // Each changed file counts once, at its strongest match, so one file is never both
    // "the crashing frame" and "in the same folder as" another frame.
    const used = (p) => hits.some((h) => h.file === p);
    const file = files.find((p) => samePath(p, frame.file) && !used(p));
    if (file) { hits.push({ kind: 'file', w: WEIGHT.file * w, frame, file, dist }); return; }
    let near = 0, dir = null;
    for (const p of files) {
      const n = used(p) ? 0 : nearness(p, frame.file);
      if (n > near) { near = n; dir = p; }
    }
    if (dir) hits.push({ kind: near === 1 ? 'dir' : 'package', w: WEIGHT.dir * near * w, frame, file: dir, dist });
  });
  hits.sort((a, b) => b.w - a.w);
  const reasons = [];
  let score = 0;
  if (hits.length) {
    score = hits[0].w + WEIGHT.others * hits.slice(1).reduce((s, h) => s + h.w, 0);
    for (const h of hits.slice(0, 3)) {
      const where = h.dist === 0 ? 'the crashing frame' : `stack frame ${h.dist} above the crash`;
      reasons.push(h.kind === 'file'
        ? `changed ${h.file}, which is ${where}`
        : `changed ${h.file}, in the same ${h.kind === 'dir' ? 'folder' : 'package'} as ${where} (${normalisePath(h.frame.file)})`);
    }
  }
  const named = mentions(commit.message, frames).slice(0, 2);
  if (named.length) {
    score += WEIGHT.name * named.length;
    reasons.push(`commit message mentions ${named.join(' and ')} from the stack trace`);
  }
  if (score > 0) {
    const lines = (commit.files || []).reduce((s, f) => s + (f.additions || 0) + (f.deletions || 0), 0);
    score += WEIGHT.size * Math.log10(1 + lines);
    // A merge repeats the changes of the commits it brought in, so blame those first.
    if (/^merge /i.test(commit.message || '')) score *= WEIGHT.merge;
  }
  return { sha: commit.sha, author: commit.author ?? null, score: Math.round(score * 1000) / 1000, reasons };
}

export function rank(error, deploy) {
  const frames = (error?.frames || []).filter((f) => f && f.file && f.inApp !== false);
  const commits = deploy?.commits || [];
  const firstSeen = Date.parse(error?.firstSeen);
  const deployedAt = Date.parse(deploy?.at);
  if (Number.isFinite(firstSeen) && Number.isFinite(deployedAt) && firstSeen < deployedAt) {
    return { verdict: 'pre-existing', confidence: 'high', suspects: [],
      note: 'The error was first seen before this deployment, so no commit in it can be the cause.' };
  }
  if (!frames.length) return { verdict: 'no-stack', confidence: 'none', suspects: [], note: 'The error has no in-app stack frames to match.' };
  const suspects = commits.map((c) => scoreCommit(c, frames)).filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score || String(a.sha).localeCompare(String(b.sha)));
  if (!suspects.length) {
    return { verdict: 'no-match', confidence: 'none', suspects: [],
      note: 'No commit in this deployment touched a file or folder in the stack trace. Check config, data or a dependency.' };
  }
  const gap = suspects[0].score - (suspects[1]?.score ?? 0);
  // Thresholds from the dev repos in bench/: a clear lead over the runner-up is what predicts a right answer.
  const top = suspects[0].score;
  const confidence = top >= 0.8 && gap >= 0.3 ? 'high' : top >= 0.5 && gap >= 0.1 ? 'medium' : 'low';
  return { verdict: 'suspects', confidence, suspects };
}
