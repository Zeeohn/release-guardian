# Release Guardian benchmark

Dataset built 2026-12-03. Each case is a real Python crash from a GitHub issue where someone ran `git bisect` and posted the first bad commit. The ranker gets the traceback and the 20 commits that end at the bad one. It never sees the label.

## Dev repos (used for tuning): 68 crashes, 47 repos

| Method | Right on first guess | Right in top 3 | Gave an answer |
|---|---|---|---|
| Release Guardian | 40% | 63% | 100% |
| Touched the crashing file | 22% | 34% | 60% |
| Biggest commit | 21% | 46% | 100% |
| Random order | 5% | 15% | 100% |

| Reported confidence | Crashes | Top suspect right |
|---|---|---|
| high | 19 | 63% |
| medium | 14 | 50% |
| low | 35 | 23% |

## Held-out test repos: 51 crashes, 38 repos

| Method | Right on first guess | Right in top 3 | Gave an answer |
|---|---|---|---|
| Release Guardian | 49% | 65% | 96% |
| Touched the crashing file | 25% | 37% | 65% |
| Biggest commit | 18% | 55% | 100% |
| Random order | 5% | 15% | 100% |

| Reported confidence | Crashes | Top suspect right |
|---|---|---|
| high | 15 | 87% |
| medium | 15 | 40% |
| low | 19 | 32% |
| no answer | 2 | n/a |

**Limits:** Python only, open-source repos, and people bisect hard bugs more often than easy ones. The test set is small (51 crashes), so each percentage can be off by about 14 points. The weights were tuned on the dev repos only, and the test repos were scored after that.

Reproduce: `node bench/collect.mjs && node bench/run.mjs`
