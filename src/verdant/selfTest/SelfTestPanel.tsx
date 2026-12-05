import { useState } from 'react';
import type { SelfTestCheck } from './joinSelfTest';

/** Pre-production join self-test panel; only mounted in `vite build --mode test`. */
export default function SelfTestPanel() {
  const [running, setRunning] = useState(false);
  const [checks, setChecks] = useState<SelfTestCheck[]>([]);
  const [verdict, setVerdict] = useState<'idle' | 'running' | 'passed' | 'failed'>('idle');
  const run = async () => {
    if (running) return;
    setRunning(true);
    setVerdict('running');
    setChecks([]);
    try {
      const { runJoinSelfTest } = await import('./joinSelfTest');
      const report = await runJoinSelfTest((c) => setChecks((prev) => [...prev, c]));
      setVerdict(report.ok ? 'passed' : 'failed');
    } catch (err) {
      setChecks((prev) => [...prev, { name: 'self-test ran to completion', ok: false, detail: String(err) }]);
      setVerdict('failed');
    } finally {
      setRunning(false);
    }
  };
  return (
    <section aria-labelledby="heading-self-test">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="heading-self-test" className="font-display text-base font-semibold text-[#F9FAFB]">
            Join self-test
          </h2>
          <p className="mt-1 text-sm text-[#9CA3AF]">
            Plays the VerdantUI owner with VerdantUI's own code, in this runtime, and takes a throwaway helper
            through invite, approval, a sealed thread and a signed reply. Nothing leaves the page.
          </p>
        </div>
        <button
          id="verdant-self-test-run"
          type="button"
          onClick={run}
          disabled={running}
          className="shrink-0 rounded-md border border-[#10B981]/50 bg-[#10B981]/15 px-5 py-2.5 font-display text-xs font-semibold text-[#10B981] hover:bg-[#10B981]/25 disabled:opacity-45"
        >
          {running ? 'Running…' : 'Run join self-test'}
        </button>
      </div>
      {verdict !== 'idle' && (
        <div className="mt-3 rounded-lg border border-[#1F2937] bg-[#111827] p-4 font-mono text-xs" data-verdict={verdict}>
          <div id="verdant-self-test-verdict" className="mb-2 font-semibold text-[#F9FAFB]">
            {verdict === 'running' ? 'SELF-TEST RUNNING' : verdict === 'passed' ? 'SELF-TEST PASSED' : 'SELF-TEST FAILED'}
          </div>
          <ul className="space-y-1">
            {checks.map((c) => (
              <li key={c.name} className={c.ok ? 'text-[#10B981]' : 'text-[#EF4444]'}>
                {c.ok ? 'PASS' : 'FAIL'} {c.name}
                {c.detail ? <span className="text-[#6B7280]"> — {c.detail}</span> : null}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
