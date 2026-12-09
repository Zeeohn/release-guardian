// Scores the production ranker (src/rank.js) on bench/dataset.json and writes bench/RESULTS.md.
// Usage: node bench/run.mjs [dev|test|all]   (tune on dev only; report test)
import { readFileSync, writeFileSync } from 'node:fs';
import { rank } from '../src/rank.js';

const HERE = new URL('.', import.meta.url).pathname;
const data = JSON.parse(readFileSync(`${HERE}dataset.json`, 'utf8'));
// The collector lists the bad commit first. Order by sha so no method can read the answer
// from the list order, and drop issues that bisected to the same commit.
const seen = new Set();
data.cases = data.cases.filter((c) => !seen.has(c.guilty) && seen.add(c.guilty));
for (const c of data.cases) c.commits.sort((a, b) => a.sha.localeCompare(b.sha));
const which = process.argv[2] || 'all';

const deployOf = (c) => ({ at: '2026-01-01T00:00:00Z', commits: c.commits });
const errorOf = (c) => ({ firstSeen: '2026-01-01T01:00:00Z', frames: c.frames });
const churn = (k) => k.files.reduce((s, f) => s + (f.additions || 0) + (f.deletions || 0), 0);

// Each method returns an ordered list of shas (best first). An empty list means "I don't know".
const methods = {
  'Release Guardian': (c) => rank(errorOf(c), deployOf(c)).suspects.map((s) => s.sha),
  'Touched the crashing file': (c) => {
    const top = c.frames.at(-1).file;
    return c.commits.filter((k) => k.files.some((f) => f.path === top)).map((k) => k.sha).sort(); // sha order, so it can't see which commit is newest
  },
  'Biggest commit': (c) => [...c.commits].sort((a, b) => churn(b) - churn(a)).map((k) => k.sha),
  // Expected value of a random order, computed exactly below.
  'Random order': null,
};

function score(cases, fn) {
  const n = cases.length, size = data.deploySize;
  if (!fn) return { n, top1: 1 / size, top3: 3 / size, answered: 1 };
  let top1 = 0, top3 = 0, answered = 0;
  for (const c of cases) {
    const at = fn(c).indexOf(c.guilty);
    if (fn(c).length) answered++;
    if (at === 0) top1++;
    if (at >= 0 && at < 3) top3++;
  }
  return { n, top1: top1 / n, top3: top3 / n, answered: answered / n };
}

// How often the top suspect is right, split by the confidence Release Guardian reports.
function byConfidence(cases) {
  const out = {};
  for (const c of cases) {
    const r = rank(errorOf(c), deployOf(c));
    const b = (out[r.suspects.length ? r.confidence : 'no answer'] ??= { n: 0, right: 0 });
    b.n++; if (r.suspects[0]?.sha === c.guilty) b.right++;
  }
  return out;
}

const pct = (x) => `${(100 * x).toFixed(0)}%`;
const splits = which === 'all' ? ['dev', 'test'] : [which];
let md = `# Release Guardian benchmark\n\nDataset built ${data.builtAt}. Each case is a real Python crash from a GitHub issue where someone ran \`git bisect\` and posted the first bad commit. The ranker gets the traceback and the ${data.deploySize} commits that end at the bad one. It never sees the label.\n`;
for (const split of splits) {
  const cases = data.cases.filter((c) => c.split === split);
  md += `\n## ${split === 'test' ? 'Held-out test repos' : 'Dev repos (used for tuning)'}: ${cases.length} crashes, ${new Set(cases.map((c) => c.repo)).size} repos\n\n| Method | Right on first guess | Right in top 3 | Gave an answer |\n|---|---|---|---|\n`;
  for (const [name, fn] of Object.entries(methods)) {
    const s = score(cases, fn);
    md += `| ${name} | ${pct(s.top1)} | ${pct(s.top3)} | ${pct(s.answered)} |\n`;
  }
  const conf = byConfidence(cases);
  md += `\n| Reported confidence | Crashes | Top suspect right |\n|---|---|---|\n`;
  for (const k of ['high', 'medium', 'low', 'no answer']) if (conf[k]) md += `| ${k} | ${conf[k].n} | ${k === 'no answer' ? 'n/a' : pct(conf[k].right / conf[k].n)} |\n`;
}
md += `\n**Limits:** Python only, open-source repos, and people bisect hard bugs more often than easy ones. The test set is small (51 crashes), so each percentage can be off by about 14 points. The weights were tuned on the dev repos only, and the test repos were scored after that.\n\nReproduce: \`node bench/collect.mjs && node bench/run.mjs\`\n`;
console.log(md);
if (which === 'all') writeFileSync(`${HERE}RESULTS.md`, md);
