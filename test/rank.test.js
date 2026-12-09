import test from 'node:test';
import assert from 'node:assert/strict';
import { rank, samePath, normalisePath } from '../src/rank.js';

const deploy = {
  at: '2026-11-24T10:00:00Z',
  commits: [
    { sha: 'aaa', author: 'ada', message: 'tweak README', files: [{ path: 'README.md', additions: 3 }] },
    { sha: 'bbb', author: 'bayo', message: 'refactor chargeCard retries',
      files: [{ path: 'services/api/src/payments/charge.ts', additions: 40, deletions: 12 }] },
    { sha: 'ccc', author: 'chi', message: 'new invoice footer',
      files: [{ path: 'services/api/src/payments/invoice.ts', additions: 8 }] },
  ],
};
const error = {
  firstSeen: '2026-11-24T10:05:00Z',
  frames: [
    { file: 'node_modules/express/lib/router.js', inApp: false },
    { file: 'app:///src/routes/checkout.ts', function: 'postCheckout' },
    { file: 'app:///src/payments/charge.ts', function: 'Payments.chargeCard' },
  ],
};

test('normalisePath strips Sentry and bundler prefixes', () => {
  assert.equal(normalisePath('app:///src/a.ts'), 'src/a.ts');
  assert.equal(normalisePath('webpack:///./src/a.ts?abc'), 'src/a.ts');
});

test('samePath needs two shared segments, so bare index.js does not match', () => {
  assert.ok(samePath('services/api/src/payments/charge.ts', 'src/payments/charge.ts'));
  assert.ok(!samePath('src/a/index.js', 'src/b/index.js'));
  assert.ok(samePath('index.js', 'index.js'));
});

test('the commit that changed the crashing file ranks first with high confidence', () => {
  const r = rank(error, deploy);
  assert.equal(r.verdict, 'suspects');
  assert.equal(r.suspects[0].sha, 'bbb');
  assert.equal(r.confidence, 'high');
  assert.match(r.suspects[0].reasons.join(' '), /crashing frame/);
  assert.match(r.suspects[0].reasons.join(' '), /chargeCard/);
});

test('a same-folder change ranks below the exact file and README never appears', () => {
  const r = rank(error, deploy);
  assert.deepEqual(r.suspects.map((s) => s.sha), ['bbb', 'ccc']);
});

test('an error first seen before the deploy is pre-existing, with no suspects', () => {
  const r = rank({ ...error, firstSeen: '2026-11-24T09:00:00Z' }, deploy);
  assert.equal(r.verdict, 'pre-existing');
  assert.equal(r.suspects.length, 0);
});

test('no overlap gives no-match instead of a guess', () => {
  const r = rank({ ...error, frames: [{ file: 'src/auth/login.ts' }] }, deploy);
  assert.equal(r.verdict, 'no-match');
});

test('only library frames gives no-stack', () => {
  const r = rank({ ...error, frames: [{ file: 'node_modules/x/y.js', inApp: false }] }, deploy);
  assert.equal(r.verdict, 'no-stack');
});

test('two equal suspects lower the confidence', () => {
  const d = { ...deploy, commits: [
    { sha: 'x1', files: [{ path: 'src/payments/charge.ts' }] },
    { sha: 'x2', files: [{ path: 'src/payments/charge.ts' }] },
  ] };
  const r = rank(error, d);
  assert.notEqual(r.confidence, 'high');
});

const at = { firstSeen: '2026-11-24T10:05:00Z' };
const ranked = (frames, commits) => rank({ ...at, frames }, { at: deploy.at, commits }).suspects.map((s) => s.sha);

test('a change in the parent package is a weaker suspect than one in the same folder', () => {
  const frames = [{ file: 'pandas/core/arrays/boolean.py' }];
  assert.deepEqual(ranked(frames, [
    { sha: 'a-parent', files: [{ path: 'pandas/core/series.py' }] },
    { sha: 'b-same', files: [{ path: 'pandas/core/arrays/integer.py' }] },
    { sha: 'c-other', files: [{ path: 'docs/index.rst' }] },
  ]), ['b-same', 'a-parent']);
});

test('a shared src folder alone is not a match', () => {
  assert.deepEqual(ranked([{ file: 'src/auth/login.ts' }], [{ sha: 'a', files: [{ path: 'src/payments/charge.ts' }] }]), []);
});

test('a commit message that names a file or function in the stack breaks a tie', () => {
  const frames = [{ file: 'app/forms/wizard.py', function: 'render' }, { file: 'app/forms/views.py', function: 'get_context' }];
  assert.deepEqual(ranked(frames, [
    { sha: 'a-plain', message: 'tidy up', files: [{ path: 'app/forms/views.py' }] },
    { sha: 'b-named', message: 'Speed up the wizard', files: [{ path: 'app/forms/views.py' }] },
  ]), ['b-named', 'a-plain']);
});

test('a merge commit ranks below the commit it brought in', () => {
  const files = [{ path: 'app/forms/views.py', additions: 5 }];
  assert.deepEqual(ranked([{ file: 'app/forms/views.py' }], [
    { sha: 'a-merge', message: 'Merge pull request #7 from x/y', files },
    { sha: 'b-real', message: 'Change the form', files },
  ]), ['b-real', 'a-merge']);
});

test('a near-tie or a weak match is reported as low confidence', () => {
  const same = { files: [{ path: 'src/payments/charge.ts' }] };
  const tie = rank(error, { ...deploy, commits: [{ sha: 'x1', ...same }, { sha: 'x2', ...same }] });
  assert.equal(tie.confidence, 'low');
  const weak = rank({ ...at, frames: [{ file: 'pandas/core/arrays/boolean.py' }] },
    { at: deploy.at, commits: [{ sha: 'a', files: [{ path: 'pandas/core/series.py' }] }] });
  assert.equal(weak.confidence, 'low');
});
