// Reads what Release Guardian needs from a Jira issue created by Error Autopilot.
// The description is Atlassian Document Format (ADF): a bullet list of facts
// ("First seen: ..."), then a code block with the stack trace, innermost frame last,
// one frame per line as "file:line in function".

function textOf(node) {
  if (!node || typeof node !== 'object') return '';
  if (node.type === 'text') return String(node.text || '');
  return (Array.isArray(node.content) ? node.content : []).map(textOf).join('');
}

function walk(node, visit) {
  if (!node || typeof node !== 'object') return;
  visit(node);
  for (const child of Array.isArray(node.content) ? node.content : []) walk(child, visit);
}

const FRAME = /^(.+?)(?::(\d+))?\s+in\s+(.+)$/;

// Stack frames from the first code block, innermost last. Library frames are
// already filtered out by Error Autopilot when the event marks in-app frames.
export function framesFromDescription(adf) {
  let block = null;
  walk(adf, (n) => { if (!block && n.type === 'codeBlock') block = n; });
  if (!block) return [];
  return textOf(block)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const m = FRAME.exec(line);
      if (!m) return { file: line.slice(0, 300), function: null, line: null };
      return { file: m[1].slice(0, 300), line: m[2] ? Number(m[2]) : null, function: m[3] === '?' ? null : m[3].slice(0, 200) };
    })
    .filter((f) => f.file && f.file !== '?');
}

// The "First seen" fact, as an ISO string, or null.
export function firstSeenFromDescription(adf) {
  let found = null;
  walk(adf, (n) => {
    if (found || n.type !== 'listItem') return;
    const t = textOf(n).trim();
    const m = /^First seen:\s*(.+)$/i.exec(t);
    if (m && !Number.isNaN(Date.parse(m[1]))) found = new Date(m[1]).toISOString();
  });
  return found;
}

// Validates a deployment record stored on the issue (issue property
// "release-guardian.deploy"). Returns null when it is missing or malformed.
export function deployFromProperty(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.commits)) return null;
  if (Number.isNaN(Date.parse(value.at))) return null;
  const commits = value.commits
    .filter((c) => c && typeof c.sha === 'string' && Array.isArray(c.files))
    .slice(0, 200)
    .map((c) => ({
      sha: c.sha.slice(0, 40),
      author: typeof c.author === 'string' ? c.author.slice(0, 80) : null,
      message: typeof c.message === 'string' ? c.message.slice(0, 300) : '',
      files: c.files
        .filter((f) => f && typeof f.path === 'string')
        .slice(0, 500)
        .map((f) => ({ path: f.path.slice(0, 300), additions: Number(f.additions) || 0, deletions: Number(f.deletions) || 0 })),
    }));
  return { at: new Date(value.at).toISOString(), environment: typeof value.environment === 'string' ? value.environment.slice(0, 80) : null, commits };
}
