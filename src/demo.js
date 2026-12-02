// Demo mode: "Simulate a bad deploy".
// Judges have no Sentry or CircleCI account, so this builds what Error Autopilot and
// Build Beacon would have written to Jira: an error issue (summary + ADF description with
// facts and a stack trace) and the deployment record on the issue property
// "release-guardian.deploy". Pure functions, so every scenario is tested end to end with
// the real parser and ranker.

const PAYMENTS = {
  key: 'payments-crash',
  title: 'A payments change breaks card charges',
  expect: { verdict: 'suspects', topAuthor: 'Bayo Adeyemi' },
  error: {
    type: 'TypeError',
    message: 'Cannot read properties of undefined (reading "id") in Payments.chargeCard',
    culprit: 'services/api/src/payments/charge.ts in chargeCard',
    events: 214,
    users: 61,
    level: 'error',
    frames: [
      'services/api/src/http/router.ts:88 in handle',
      'services/api/src/payments/routes.ts:41 in postCharge',
      'services/api/src/payments/charge.ts:57 in chargeCard',
    ],
    minutesAfterDeploy: 7,
  },
  deploy: {
    environment: 'production',
    service: 'api',
    commits: [
      { sha: '7f3b2d1c9e4a5b6d8f0a1c2e3b4d5f6a7b8c9d0e', author: 'Bayo Adeyemi', message: 'Charge saved cards through the new wallet lookup in chargeCard',
        files: [{ path: 'services/api/src/payments/charge.ts', additions: 34, deletions: 12 }, { path: 'services/api/src/payments/wallet.ts', additions: 51, deletions: 0 }] },
      { sha: 'a41c0e88d2b7f6e5c4d3b2a1908f7e6d5c4b3a29', author: 'Chioma Eze', message: 'Add retry budget to the email worker',
        files: [{ path: 'services/worker/src/email/send.ts', additions: 22, deletions: 4 }] },
      { sha: 'c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0', author: 'Tunde Bello', message: 'Bump the router timeout to 15 s',
        files: [{ path: 'services/api/src/http/router.ts', additions: 2, deletions: 2 }] },
      { sha: '0e1d2c3b4a5f6e7d8c9b0a1f2e3d4c5b6a7f8e9d', author: 'Amaka Obi', message: 'Dashboard: new revenue chart',
        files: [{ path: 'apps/web/src/dashboard/Revenue.tsx', additions: 140, deletions: 18 }] },
      { sha: '5b6a7f8e9d0c1b2a3f4e5d6c7b8a9f0e1d2c3b4a', author: 'Chioma Eze', message: 'Docs: payments runbook links',
        files: [{ path: 'docs/runbooks/payments.md', additions: 9, deletions: 1 }] },
    ],
  },
};

const CONFIG = {
  key: 'config-change',
  title: 'A config change, with no guilty commit in the stack',
  expect: { verdict: 'no-match' },
  error: {
    type: 'ConnectionTimeoutError',
    message: 'Timed out after 3000 ms acquiring a database connection',
    culprit: 'services/api/src/db/pool.ts in acquire',
    events: 902,
    users: 340,
    level: 'error',
    frames: [
      'services/api/src/orders/list.ts:23 in listOrders',
      'services/api/src/db/pool.ts:112 in acquire',
    ],
    minutesAfterDeploy: 3,
  },
  deploy: {
    environment: 'production',
    service: 'api',
    commits: [
      { sha: 'd4c3b2a1f0e9d8c7b6a5f4e3d2c1b0a9f8e7d6c5', author: 'Tunde Bello', message: 'Lower the max database connections to 5 for the cost review',
        files: [{ path: 'infra/helm/api/values-production.yaml', additions: 1, deletions: 1 }] },
      { sha: 'e5f4a3b2c1d0e9f8a7b6c5d4e3f2a1b0c9d8e7f6', author: 'Amaka Obi', message: 'Dashboard: date picker fixes',
        files: [{ path: 'apps/web/src/components/DatePicker.tsx', additions: 12, deletions: 9 }] },
    ],
  },
};

const OLD_BUG = {
  key: 'pre-existing',
  title: 'An old error that was already there before the deploy',
  expect: { verdict: 'pre-existing' },
  error: {
    type: 'RangeError',
    message: 'Invalid time value in formatInvoiceDate',
    culprit: 'services/api/src/invoices/format.ts in formatInvoiceDate',
    events: 37,
    users: 9,
    level: 'warning',
    frames: [
      'services/api/src/invoices/pdf.ts:66 in renderInvoice',
      'services/api/src/invoices/format.ts:14 in formatInvoiceDate',
    ],
    minutesAfterDeploy: -180,
  },
  deploy: {
    environment: 'production',
    service: 'api',
    commits: [
      { sha: 'f6e5d4c3b2a1f0e9d8c7b6a5f4e3d2c1b0a9f8e7', author: 'Bayo Adeyemi', message: 'Invoices: show the tax line',
        files: [{ path: 'services/api/src/invoices/format.ts', additions: 6, deletions: 1 }] },
    ],
  },
};

export const SCENARIOS = { [PAYMENTS.key]: PAYMENTS, [CONFIG.key]: CONFIG, [OLD_BUG.key]: OLD_BUG };

const text = (t, marks) => (marks ? { type: 'text', text: t, marks } : { type: 'text', text: t });
const bullet = (label, value) => ({
  type: 'listItem',
  content: [{ type: 'paragraph', content: [text(`${label}: `, [{ type: 'strong' }]), text(String(value))] }],
});

// The issue Error Autopilot would create, in Atlassian Document Format.
export function issueFields(scenario, now) {
  const s = SCENARIOS[scenario];
  if (!s) throw new Error(`unknown scenario: ${scenario}`);
  const deployedAt = new Date(now.getTime() - 20 * 60_000);
  const firstSeen = new Date(deployedAt.getTime() + s.error.minutesAfterDeploy * 60_000);
  const description = {
    type: 'doc',
    version: 1,
    content: [
      { type: 'paragraph', content: [text('Demo issue created by Release Guardian’s "Simulate a bad deploy". It has the same shape as an Error Autopilot issue.', [{ type: 'em' }])] },
      {
        type: 'bulletList',
        content: [
          bullet('Error', `${s.error.type}: ${s.error.message}`),
          bullet('Culprit', s.error.culprit),
          bullet('Events', s.error.events),
          bullet('Users affected', s.error.users),
          bullet('Level', s.error.level),
          bullet('First seen', firstSeen.toISOString()),
          bullet('Environment', s.deploy.environment),
        ],
      },
      { type: 'paragraph', content: [text('Stack trace (crashing frame last):', [{ type: 'strong' }])] },
      { type: 'codeBlock', attrs: { language: 'text' }, content: [text(s.error.frames.join('\n'))] },
    ],
  };
  const deploy = {
    at: deployedAt.toISOString(),
    environment: s.deploy.environment,
    service: s.deploy.service,
    source: 'demo',
    commits: s.deploy.commits,
  };
  return {
    summary: `[Demo] ${s.error.type}: ${s.error.message}`.slice(0, 250),
    description,
    deploy,
    labels: ['release-guardian-demo'],
  };
}
