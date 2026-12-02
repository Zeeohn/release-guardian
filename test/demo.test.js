import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SCENARIOS, issueFields } from '../src/demo.js';
import { framesFromDescription, firstSeenFromDescription, deployFromProperty } from '../src/issue.js';
import { rank } from '../src/rank.js';
import { recommend } from '../src/recommend.js';

const NOW = new Date('2026-12-02T12:00:00Z');

// The demo must exercise the same path a real Error Autopilot issue takes.
function runScenario(key) {
  const f = issueFields(key, NOW);
  const error = { firstSeen: firstSeenFromDescription(f.description), frames: framesFromDescription(f.description) };
  const deploy = deployFromProperty(f.deploy);
  assert.ok(deploy, `${key}: deploy record must validate`);
  const result = rank(error, deploy);
  return { f, error, deploy, result, advice: recommend(result, deploy, NOW) };
}

test('every scenario reaches the verdict it is meant to show', () => {
  for (const [key, s] of Object.entries(SCENARIOS)) {
    const { result } = runScenario(key);
    assert.equal(result.verdict, s.expect.verdict, key);
  }
});

test('payments crash: names the guilty commit with high confidence and leans to roll back', () => {
  const { result, advice, error } = runScenario('payments-crash');
  assert.equal(error.frames.length, 3);
  assert.equal(result.confidence, 'high');
  assert.equal(result.suspects[0].sha.slice(0, 7), '7f3b2d1');
  assert.equal(result.suspects[0].author, 'Bayo Adeyemi');
  assert.ok(result.suspects[0].reasons.some((r) => r.includes('crashing frame')));
  assert.ok(result.suspects[0].reasons.some((r) => r.includes('chargeCard')));
  // The router timeout change touches a frame higher up the stack: a lower-ranked suspect.
  assert.ok(result.suspects.some((s) => s.author === 'Tunde Bello'));
  assert.equal(advice.lean, 'roll back');
  assert.equal(advice.owner, 'Bayo Adeyemi');
  assert.deepEqual(advice.options.map((o) => o.action), ['roll back', 'fix forward']);
});

test('config change: names no commit and points at config', () => {
  const { result, advice } = runScenario('config-change');
  assert.deepEqual(result.suspects, []);
  assert.equal(advice.lean, 'investigate');
  assert.match(advice.options[0].why, /config/);
});

test('pre-existing error: says a rollback will not help', () => {
  const { result, advice } = runScenario('pre-existing');
  assert.equal(result.verdict, 'pre-existing');
  assert.deepEqual(advice.options.map((o) => o.action), ['investigate']);
  assert.match(advice.options[0].why, /will not fix it/);
});

test('issue fields look like an Error Autopilot issue and fit Jira limits', () => {
  const f = issueFields('payments-crash', NOW);
  assert.ok(f.summary.startsWith('[Demo] TypeError'));
  assert.ok(f.summary.length <= 250);
  assert.deepEqual(f.labels, ['release-guardian-demo']);
  assert.equal(f.deploy.source, 'demo');
  assert.throws(() => issueFields('nope', NOW), /unknown scenario/);
});

test('an old deploy leans to fix forward and lists it first', () => {
  const { result, deploy } = runScenario('payments-crash');
  const later = new Date(Date.parse(deploy.at) + 30 * 3_600_000);
  const advice = recommend(result, deploy, later);
  assert.equal(advice.lean, 'fix forward');
  assert.deepEqual(advice.options.map((o) => o.action), ['fix forward']);
});
