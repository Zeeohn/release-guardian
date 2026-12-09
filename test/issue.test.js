import test from 'node:test';
import assert from 'node:assert/strict';
import { framesFromDescription, firstSeenFromDescription, deployFromProperty } from '../src/issue.js';
import { rank } from '../src/rank.js';

const t = (text) => ({ type: 'text', text });
const li = (s) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [t(s)] }] });

// Shape Error Autopilot writes (see app1-error-autopilot/src/core.js, description()).
const adf = {
  type: 'doc',
  version: 1,
  content: [
    { type: 'bulletList', content: [li('Level: error'), li('Environment: production'), li('First seen: 2026-11-24T10:05:00Z')] },
    { type: 'paragraph', content: [t('Stack trace (most recent call last)')] },
    {
      type: 'codeBlock',
      content: [t('app:///src/routes/checkout.ts:42 in postCheckout\napp:///src/payments/charge.ts:88 in Payments.chargeCard')],
    },
  ],
};

test('reads frames, innermost last, with line and function', () => {
  assert.deepEqual(framesFromDescription(adf), [
    { file: 'app:///src/routes/checkout.ts', line: 42, function: 'postCheckout' },
    { file: 'app:///src/payments/charge.ts', line: 88, function: 'Payments.chargeCard' },
  ]);
});

test('reads first seen from the facts list', () => {
  assert.equal(firstSeenFromDescription(adf), '2026-11-24T10:05:00.000Z');
});

test('no code block means no frames', () => {
  assert.deepEqual(framesFromDescription({ type: 'doc', content: [] }), []);
});

test('deploy property is validated and capped', () => {
  assert.equal(deployFromProperty(null), null);
  assert.equal(deployFromProperty({ at: 'not a date', commits: [] }), null);
  const d = deployFromProperty({ at: '2026-11-24T10:00:00Z', commits: [{ sha: 'abc', files: [{ path: 'src/x.ts' }, 7] }, 'junk'] });
  assert.equal(d.commits.length, 1);
  assert.deepEqual(d.commits[0].files, [{ path: 'src/x.ts', additions: 0, deletions: 0 }]);
});

test('end to end: issue description + deploy property give a ranked suspect', () => {
  const deploy = deployFromProperty({
    at: '2026-11-24T10:00:00Z',
    commits: [
      { sha: 'aaa', author: 'ada', message: 'docs', files: [{ path: 'README.md' }] },
      { sha: 'bbb', author: 'bayo', message: 'retry chargeCard', files: [{ path: 'services/api/src/payments/charge.ts', additions: 30 }] },
    ],
  });
  const r = rank({ firstSeen: firstSeenFromDescription(adf), frames: framesFromDescription(adf) }, deploy);
  assert.equal(r.verdict, 'suspects');
  assert.equal(r.suspects[0].sha, 'bbb');
});

test('deployFromProperty caps the environment name like every other stored string', () => {
  const d = deployFromProperty({ at: '2026-12-01T10:00:00Z', environment: 'x'.repeat(5000), commits: [] });
  assert.equal(d.environment.length, 80);
});

test('framesFromDescription caps frame file paths at 300 characters', () => {
  const adf = { type: 'doc', content: [{ type: 'codeBlock', content: [{ type: 'text', text: `${'a/'.repeat(400)}x.py:3 in boom` }] }] };
  assert.equal(framesFromDescription(adf)[0].file.length, 300);
});
