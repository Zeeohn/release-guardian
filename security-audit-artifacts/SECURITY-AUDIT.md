# Forge security review: Release Guardian

Date: 9 Dec 2026. Code at commit 6a12dcb (deployed as development 3.4.0 and production 2.0.0).
Method: the `forge-security-review` skill. FSRT and OpenGrep ran first, then a manual source-to-sink review led by the manifest.

## Result
I found no exploitable vulnerabilities. Two hardening points need validation and appear below. All three OpenGrep hits are in local benchmark scripts that the deployed app does not include.

## Attack surface (from `manifest.yml`)
| Entry point | Handler | Input | Runs Jira calls as |
|---|---|---|---|
| `rovo:action` / MCP tool `issue-context` | `index.issueContext` | `issueKey` (LLM or MCP client) | `api.asUser()` |
| `rovo:action` / MCP tool `suspect-changes` | `index.suspectChanges` | `issueKey` | `api.asUser()` |
| `rovo:action` / MCP tool `simulate-bad-deploy` | `index.simulateBadDeploy` | `projectKey`, `scenario` | `api.asUser()` (writes: creates an issue and sets an issue property) |
| `jira:projectPage` (UI Kit) → resolver `simulate` | `resolver.handler` | `projectKey`, `scenario` from `invoke()` | `api.asUser()` |

The app has none of the following: `api.asApp()`, web triggers, scheduled triggers, `permissions.external`, remotes, Forge storage, secrets, logging, or HTML sinks. The UI Kit page renders only UI Kit components. Scopes: `read:jira-work` and `write:jira-work`, and the `simulate-bad-deploy` write path needs the second one.

## Category review
- **AuthN/AuthZ.** Every Jira call uses `api.asUser()`, so Jira checks the caller's own permissions on each issue and project. Rovo and MCP callers can reach only what they could already open in Jira. I found no `asApp()` privilege gap and no IDOR, because every key the caller supplies goes to Jira as that caller.
- **Injection.** Each URL is built with the `route` tagged template, which encodes its values. The app checks keys first: `issueKey` against `^[A-Z][A-Z0-9_]+-\d+$`, `projectKey` against `^[A-Z][A-Z0-9_]{1,9}$`, and `scenario` against an allow-list (`SCENARIOS`). Request bodies are built with `JSON.stringify`. I found no SQL, eval, child process or filesystem use in `src/`.
- **Tenant isolation.** The app keeps no module-level state that changes, no cache and no storage. Each invocation reads only from the caller's site.
- **Egress and remotes.** None. Data does not leave Atlassian, so the app qualifies for Runs on Atlassian.
- **Secrets and storage.** None.
- **Rovo agents.** All actions use `asUser`. The one write action (`simulate-bad-deploy`) needs the user to confirm it in Rovo. The app does not fetch or render any URL that the LLM produced.
- **Dependencies.** `npm audit --omit=dev`: 0 vulnerabilities, after the `overrides` for prosemirror-view, glob and minimatch.

## Deterministic findings (triaged)
| Tool / rule | Location | Verdict |
|---|---|---|
| OpenGrep `forge-sandbox-no-child-process` (ERROR) | `bench/collect.mjs:7` | **Dropped.** `bench/` holds Node scripts that run on a developer machine to build the benchmark. No handler in `manifest.yml` points there, and `src/` never imports it (the only "bench/" matches in `src/rank.js` are comments). |
| OpenGrep `forge-sandbox-no-filesystem` (WARNING) | `bench/collect.mjs:10`, `bench/run.mjs:3` | **Dropped**, for the same reason. |
| FSRT | (whole project) | 0 findings. See the coverage note. |

## Security concerns (needs validation, not confirmed)
1. **The resolver prefers payload over context for the project key.** `src/resolver.js`: `const projectKey = payload?.projectKey || context?.extension?.project?.key;`. A user on the project page can send another project's key. The call runs `asUser`, so Jira still refuses any project the user can't create issues in. This is not an escalation, but the `prefer-context-authz` rule recommends using `context.extension.project.key` only. (CWE-639, hardening.)
2. **Text from the issue can reach the Rovo LLM.** File paths and function names from an issue's stack trace and deploy record appear in the `reasons` strings that the agent reads. Anyone who can edit an issue could put instructions there (indirect prompt injection). The impact is limited because:
   - every action runs as the user who asks;
   - the only write needs the user to confirm it in Rovo;
   - the agent prompt says to report only what the actions return.

   Deploy-record strings have length limits. Frame file paths taken from the description (`issue.js` `framesFromDescription`) do not. (CWE-74, needs runtime verification in Rovo.)

## Coverage and evidence gaps
- FSRT v0.1.1: status `completed`, 0 findings. Its report lists `"scanned":[""]` and the run took about 5 ms, so FSRT may not have analysed the handlers. Don't count its clean result as coverage.
- OpenGrep 1.16.2 with the 46 packaged Forge rules: `completed`, 3 findings, 0 file errors.
- Not run: Snyk and gitleaks (not installed). `npm audit` ran separately.
- Category indexes loaded: global, rovo-agents, plus the `prefer-context-authz` subrule. I did not load the others: webtrigger, egress, secrets-storage, tenant-isolation and SQL injection have no matching modules or code. For authn-authz, manifest-config, auditing and misc, I checked their main concerns by hand (scopes, no `asApp`, CSP not relevant to UI Kit, dependencies) without loading the full rule files.
- Not verified at runtime: Rovo's confirmation prompt for `simulate-bad-deploy` in the production environment, and how Rovo handles injected text in action results.
