import Resolver from '@forge/resolver';
import { simulateBadDeploy, suspectChanges } from './index.js';

// Backend for the demo project page: the same code paths as the Rovo actions and MCP tools,
// so the page, the agent and the MCP server always give the same answer.
const resolver = new Resolver();

resolver.define('simulate', async ({ payload, context }) => {
  const projectKey = payload?.projectKey || context?.extension?.project?.key;
  const created = await simulateBadDeploy({ projectKey, scenario: payload?.scenario });
  if (!created.ok) return created;
  const analysis = await suspectChanges({ issueKey: created.issueKey });
  return { ...created, analysis };
});

export const handler = resolver.getDefinitions();
