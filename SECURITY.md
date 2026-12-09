# Security review: Release Guardian (9 Dec 2026)

## What was checked
- `npm audit --omit=dev`: 11 issues before (9 high, 2 moderate), 0 after. All of them were in packages pulled in by `@forge/bridge` and `@forge/api` (prosemirror-view, glob, minimatch). `package.json` now pins fixed versions with `overrides`. The 25 tests pass.
- Every Jira call uses `api.asUser()`. The app can read or change only what the person who asks can already read or change.
- Every Jira URL is built with the `route` template, which escapes its values. The app checks issue keys against `^[A-Z][A-Z0-9_]+-\d+$` and project keys against `^[A-Z][A-Z0-9_]{1,9}$` before it uses them.
- The app checks the deploy record (`release-guardian.deploy` issue property) before it reads it. It keeps at most 200 commits and 500 files per commit, and it shortens every string. The `environment` field had no length limit, so this review added one (80 characters) with a test.
- No data leaves Atlassian. The app has no `external.fetch` permissions and no remote back end. It qualifies for Runs on Atlassian.
- The only action that writes is `simulate-bad-deploy`. Rovo asks the person to confirm it before it runs.

## Known limit
Anyone who can edit an issue can also change its deploy record, and so change which commits appear as suspects. That matches Jira's own permissions for the issue. In the full build, Build Beacon writes the record. Release Guardian also says the record is evidence for a person to check, and the person makes the decision.
