// What the on-call person should consider next, from the ranking result.
// Release Guardian never decides: it lays out the options with the evidence for each,
// names who knows the change best, and says when it cannot tell.

const HOUR = 3_600_000;

export function recommend(result, deploy, now = new Date()) {
  const age = deploy?.at ? now.getTime() - Date.parse(deploy.at) : Number.NaN;
  const recent = Number.isFinite(age) && age >= 0 && age <= 24 * HOUR;
  const top = result?.suspects?.[0];

  switch (result?.verdict) {
    case 'pre-existing':
      return {
        lean: 'investigate',
        owner: null,
        options: [{ action: 'investigate', why: 'The error started before this deployment, so rolling it back will not fix it.' }],
      };
    case 'no-match':
      return {
        lean: 'investigate',
        owner: null,
        options: [
          { action: 'investigate', why: 'No commit touched the code in the stack trace. Look at config, data, infrastructure or a dependency that shipped with the deploy.' },
          ...(recent ? [{ action: 'roll back', why: 'The deploy is recent, so a rollback is cheap if a config change in it is the cause.' }] : []),
        ],
      };
    case 'suspects': {
      const options = [];
      if (recent) {
        options.push({
          action: 'roll back',
          why: `Revert to the previous release. The deploy is ${Math.round(age / 60_000)} minutes old, so few later changes depend on it.`,
        });
      }
      options.push({
        action: 'fix forward',
        why: `Patch the top suspect ${String(top.sha).slice(0, 7)}${top.author ? ` (${top.author})` : ''}: ${top.reasons[0] ?? 'it matches the stack trace'}.`,
      });
      if (!recent) options.reverse();
      // High confidence + recent deploy: rolling back is the cheap, safe default. Otherwise lean
      // on the person who knows the change.
      const lean = result.confidence === 'high' && recent ? 'roll back' : 'fix forward';
      return { lean, owner: top.author ?? null, options };
    }
    default:
      return {
        lean: 'investigate',
        owner: null,
        options: [{ action: 'investigate', why: 'There is not enough data to point at a change.' }],
      };
  }
}
