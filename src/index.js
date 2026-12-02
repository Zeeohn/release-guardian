import api, { route } from '@forge/api';
import { framesFromDescription, firstSeenFromDescription, deployFromProperty } from './issue.js';
import { rank } from './rank.js';
import { recommend } from './recommend.js';
import { SCENARIOS, issueFields } from './demo.js';

// Probe for Codegeist 2026: checks that a rovo:action runs as the calling
// user and can read issue context, through both Rovo chat and the MCP server.
export async function issueContext(payload, context) {
  const key = String(payload?.issueKey || payload?.context?.jira?.issueKey || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]+-\d+$/.test(key)) {
    return { ok: false, error: 'issueKey must look like KAN-1' };
  }
  const res = await api.asUser().requestJira(
    route`/rest/api/3/issue/${key}?fields=summary,status,assignee,updated`
  );
  if (!res.ok) {
    return { ok: false, issueKey: key, status: res.status };
  }
  const issue = await res.json();
  const f = issue.fields || {};
  return {
    ok: true,
    issueKey: key,
    summary: f.summary ?? null,
    status: f.status?.name ?? null,
    assignee: f.assignee?.displayName ?? null,
    updated: f.updated ?? null,
    calledBy: context?.accountId ? 'user' : 'unknown',
  };
}


const DEPLOY_PROPERTY = 'release-guardian.deploy';

// Rovo action and MCP tool: which commits in the last deploy most likely caused
// the error on this issue. Code ranks; the agent only explains the result.
export async function suspectChanges(payload) {
  const key = String(payload?.issueKey || payload?.context?.jira?.issueKey || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]+-\d+$/.test(key)) return { ok: false, error: 'issueKey must look like KAN-1' };

  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${key}?fields=summary,description`);
  if (!res.ok) return { ok: false, issueKey: key, status: res.status };
  const issue = await res.json();
  const adf = issue.fields?.description;
  const error = { firstSeen: firstSeenFromDescription(adf), frames: framesFromDescription(adf) };

  const prop = await api.asUser().requestJira(route`/rest/api/3/issue/${key}/properties/${DEPLOY_PROPERTY}`);
  const deploy = prop.ok ? deployFromProperty((await prop.json()).value) : null;
  if (!deploy) {
    return { ok: true, issueKey: key, verdict: 'no-deploy', note: 'No deployment is linked to this issue yet.', frames: error.frames.length };
  }

  const result = rank(error, deploy);
  return {
    ok: true,
    issueKey: key,
    summary: issue.fields?.summary ?? null,
    deployedAt: deploy.at,
    environment: deploy.environment,
    verdict: result.verdict,
    confidence: result.confidence,
    note: result.note ?? null,
    suspects: result.suspects.slice(0, 3).map((s) => ({ sha: s.sha, author: s.author, score: s.score, reasons: s.reasons })),
    // Options for the person on call, with the evidence for each. The person decides.
    next: recommend(result, deploy),
  };
}

// Pick an issue type the project can create: Bug if it has one, else Task, else the first
// standard (non sub-task) type.
async function issueTypeFor(projectKey) {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`);
  if (!res.ok) return null;
  const body = await res.json();
  const types = (body.issueTypes || body.values || []).filter((t) => !t.subtask);
  return (types.find((t) => t.name === 'Bug') || types.find((t) => t.name === 'Task') || types[0])?.id ?? null;
}

// Rovo action and MCP tool for demo mode: creates an error issue the way Error Autopilot
// would, links a deployment the way Build Beacon would, and returns the new issue key.
// Rovo asks the user to confirm before it runs, because it writes to Jira.
export async function simulateBadDeploy(payload) {
  const projectKey = String(payload?.projectKey || payload?.context?.jira?.projectKey || '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9_]{1,9}$/.test(projectKey)) return { ok: false, error: 'projectKey must look like KAN' };
  const scenario = String(payload?.scenario || 'payments-crash').trim();
  if (!SCENARIOS[scenario]) return { ok: false, error: `scenario must be one of: ${Object.keys(SCENARIOS).join(', ')}` };

  const issuetypeId = await issueTypeFor(projectKey);
  if (!issuetypeId) return { ok: false, error: `Cannot create issues in ${projectKey}, or it does not exist.` };
  const f = issueFields(scenario, new Date());
  const create = (withLabels) => api.asUser().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fields: {
        project: { key: projectKey },
        issuetype: { id: issuetypeId },
        summary: f.summary,
        description: f.description,
        ...(withLabels ? { labels: f.labels } : {}),
      },
    }),
  });
  // Some projects hide the labels field on the create screen: retry without it.
  let res = await create(true);
  if (res.status === 400) res = await create(false);
  if (!res.ok) return { ok: false, error: `Jira refused the demo issue (HTTP ${res.status}).` };
  const { key } = await res.json();

  const prop = await api.asUser().requestJira(route`/rest/api/3/issue/${key}/properties/${DEPLOY_PROPERTY}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(f.deploy),
  });
  if (!prop.ok) return { ok: false, issueKey: key, error: `Created ${key}, but could not link the deployment (HTTP ${prop.status}).` };

  return {
    ok: true,
    issueKey: key,
    scenario,
    title: SCENARIOS[scenario].title,
    deployedAt: f.deploy.at,
    commits: f.deploy.commits.length,
    next: `Ask: which change in the last deploy broke ${key}?`,
  };
}
