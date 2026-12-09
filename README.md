# Release Guardian

A Forge app for Jira. When a deploy goes out and a new error appears, Release Guardian ranks the commits in that deploy by how likely each one caused the error. It gives the reasons and a confidence level, then the options: roll back, fix forward or investigate. The person on call decides.

Code ranks the commits, not the LLM. Rovo explains the result. See `bench/RESULTS.md` for how often it is right.

## Try it
1. Install the app on a Jira site that has Rovo (Jira Standard, Premium or Enterprise).
2. Open any Jira project. In the project sidebar, open **Release Guardian demo** and press **Simulate a bad deploy**. The app creates an error issue with a linked deployment and shows its verdict. You don't need Sentry or CircleCI accounts.
3. In Rovo chat, pick the **Release Guardian** agent and ask "Which change in the last deploy broke PROJ-123?" Use the issue key from step 2.

## MCP server
The same three tools (`issue-context`, `suspect-changes`, `simulate-bad-deploy`) are served at `https://mcp.atlassian.com/forge/<appId>`. `rovo:mcp` is a Forge Preview feature, so a site admin must turn on external MCP access before an MCP client such as Claude Code or Cursor can connect.

## Data and permissions
- Every Jira call runs as the user who asks (`api.asUser()`).
- Scopes: `read:jira-work` and `write:jira-work`. The write scope is used only by `simulate-bad-deploy`, and Rovo asks the user to confirm before that action runs.
- The app makes no external calls and has no storage. No data leaves Atlassian (Runs on Atlassian).
- Security review: `SECURITY.md` and `security-audit-artifacts/SECURITY-AUDIT.md`.

## Where the data comes from
Release Guardian reads the error from the issue description, in the format Error Autopilot (Sentry to Jira) writes. It reads the deployment from the issue property `release-guardian.deploy`. Today the demo mode writes that property. Next, Build Beacon (CircleCI to Jira) will write it for real deploys.

## Develop
```
npm install
npm test                 # 26 unit tests
forge lint
forge deploy -e development
node bench/collect.mjs && node bench/run.mjs   # rebuild and score the benchmark
```
