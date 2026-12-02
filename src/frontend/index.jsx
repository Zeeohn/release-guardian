import React, { useState } from 'react';
import ForgeReconciler, {
  Box, Button, Code, Heading, Inline, Link, Lozenge, RadioGroup, SectionMessage, Stack, Text, useProductContext,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const SCENARIOS = [
  { value: 'payments-crash', label: 'A payments change breaks card charges' },
  { value: 'config-change', label: 'A config change, with no guilty commit in the stack' },
  { value: 'pre-existing', label: 'An old error that was there before the deploy' },
];

const CONFIDENCE = { high: 'success', medium: 'moved', low: 'default', none: 'default' };

function Result({ r }) {
  if (!r.ok) {
    return <SectionMessage appearance="error" title="Could not run the demo"><Text>{r.error}</Text></SectionMessage>;
  }
  const a = r.analysis || {};
  return (
    <Stack space="space.200">
      <SectionMessage appearance="success" title={`Created ${r.issueKey}`}>
        <Text>
          {r.title}. A deployment with {r.commits} commits is linked to it. <Link href={`/browse/${r.issueKey}`}>Open {r.issueKey}</Link>
        </Text>
      </SectionMessage>
      <Inline space="space.100" alignBlock="center">
        <Heading size="small">Verdict: {a.verdict}</Heading>
        {a.confidence && <Lozenge appearance={CONFIDENCE[a.confidence] || 'default'}>{`confidence ${a.confidence}`}</Lozenge>}
      </Inline>
      {a.note && <Text>{a.note}</Text>}
      {(a.suspects || []).map((s, i) => (
        <Box key={s.sha} padding="space.100">
          <Text>
            <Code>{s.sha.slice(0, 7)}</Code> {s.author || 'unknown author'} {i === 0 ? '(top suspect)' : ''}
          </Text>
          {s.reasons.map((reason) => <Text key={reason}>• {reason}</Text>)}
        </Box>
      ))}
      {a.next && (
        <Stack space="space.100">
          <Heading size="small">Options (you decide)</Heading>
          {a.next.owner && <Text>Best person to ask: {a.next.owner}</Text>}
          {a.next.options.map((o) => <Text key={o.action}>• {o.action}: {o.why}</Text>)}
        </Stack>
      )}
      <Text>In Rovo Chat, ask Release Guardian: "Which change in the last deploy broke {r.issueKey}?"</Text>
    </Stack>
  );
}

function App() {
  const ctx = useProductContext();
  const projectKey = ctx?.extension?.project?.key;
  const [scenario, setScenario] = useState('payments-crash');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  const run = async () => {
    setBusy(true);
    setResult(null);
    try {
      setResult(await invoke('simulate', { projectKey, scenario }));
    } catch (e) {
      setResult({ ok: false, error: 'The demo failed to run. Try again.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack space="space.300">
      <Heading size="medium">Release Guardian demo</Heading>
      <Text>
        No Sentry or CircleCI needed. This creates an error issue the way Error Autopilot would, links a deployment the way
        Build Beacon would, and runs Release Guardian on it.
      </Text>
      <RadioGroup name="scenario" value={scenario} options={SCENARIOS} onChange={(e) => setScenario(e.target.value)} />
      <Box>
        <Button appearance="primary" isDisabled={busy || !projectKey} onClick={run}>
          {busy ? 'Simulating…' : `Simulate a bad deploy in ${projectKey || 'this project'}`}
        </Button>
      </Box>
      {result && <Result r={result} />}
    </Stack>
  );
}

ForgeReconciler.render(<App />);
