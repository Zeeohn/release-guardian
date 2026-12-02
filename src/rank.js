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

const WEIGHT = { file: 1, dir: 0.3, name: 0.2, others: 0.25, size: 0.01 };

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
    const dir = files.find((p) => sameDir(p, frame.file) && !used(p));
    if (dir) hits.push({ kind: 'dir', w: WEIGHT.dir * w, frame, file: dir, dist });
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
        : `changed ${h.file}, in the same folder as ${where} (${normalisePath(h.frame.file)})`);
    }
  }
  const top = frames[frames.length - 1];
  const fn = top?.function && String(top.function).split('.').pop();
  if (fn && fn.length > 3 && String(commit.message || '').toLowerCase().includes(fn.toLowerCase())) {
    score += WEIGHT.name;
    reasons.push(`commit message names the crashing function ${fn}`);
  }
  if (score > 0) {
    const lines = (commit.files || []).reduce((s, f) => s + (f.additions || 0) + (f.deletions || 0), 0);
    score += WEIGHT.size * Math.log10(1 + lines);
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
  const confidence = suspects[0].score >= 0.8 && gap >= 0.3 ? 'high' : suspects[0].score >= 0.3 ? 'medium' : 'low';
  return { verdict: 'suspects', confidence, suspects };
}
