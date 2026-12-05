import type { ContainerLogLine, RoutingTier, WakeRecord } from '../types/container';

interface ContainerOutputStreamProps {
  wakes: WakeRecord[];
  logs: ContainerLogLine[];
  coalesceWindowMs: number;
}

function formatUtc(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return `${d.toISOString().slice(11, 19)}Z`;
}

function logLevelColor(level: ContainerLogLine['level']): string {
  switch (level) {
    case 'gate':
      return 'text-[#94A3B8]';
    case 'wake':
      return 'text-[#38BDF8]';
    case 'assistant':
      return 'text-[#10B981]';
    case 'publish':
      return 'text-[#10B981]';
    case 'warn':
      return 'text-[#F59E0B]';
    case 'error':
      return 'text-[#EF4444]';
    default:
      return 'text-[#94A3B8]';
  }
}

function tierDisplay(tier: RoutingTier): { label: string; color: string } {
  switch (tier) {
    case 'weights-deep':
      return { label: 'WEIGHTS DEEP', color: 'text-[#10B981]' };
    case 'weights-fast':
      return { label: 'WEIGHTS FAST', color: 'text-[#38BDF8]' };
    case 'tier0-gate':
      return { label: 'T0 GATE', color: 'text-[#94A3B8]' };
  }
}

export function ContainerOutputStream({
  wakes,
  logs,
  coalesceWindowMs,
}: ContainerOutputStreamProps) {
  const coalesceSec = (coalesceWindowMs / 1000).toFixed(1);
  return (
    <section className="flex min-h-0 flex-1 flex-col border-b border-[#1E293B] bg-[#07090E]">
      {/* Wake Executions & Container Output */}
      <div className="border-b border-[#1E293B] px-5 py-4">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex items-baseline gap-3">
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#94A3B8]">
              Container Wake &amp; Gate Output
            </h2>
            <span className="font-mono text-[11px] tabular-nums text-[#64748B]">
              Tier-0 relevance gate · {coalesceSec}s adaptive coalescing · 100% In-Browser Verdant Assistant (Zero External Processes)
            </span>
          </div>
          <span className="font-mono text-[11px] tabular-nums text-[#94A3B8]">
            {wakes.length} recorded wake{wakes.length === 1 ? '' : 's'}
          </span>
        </div>

        {wakes.length === 0 ? (
          <div className="border-t border-[#1E293B] py-5 font-mono text-xs text-[#64748B]">
            Awaiting initial container wake probe…
          </div>
        ) : (
          <div className="max-h-[300px] divide-y divide-[#1E293B] overflow-y-auto pr-1">
            {wakes.slice(0, 10).map((wake) => {
              const tier = tierDisplay(wake.routingTier);
              return (
                <article key={wake.wakeId} className="py-3 first:pt-1 last:pb-1">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 font-mono text-[11px] tabular-nums">
                    <div className="flex flex-wrap items-center gap-x-2">
                      <span className="text-[#64748B]">{formatUtc(wake.completedAt)}</span>
                      <span className={`font-semibold ${tier.color}`}>{tier.label}</span>
                      <span className="text-[#475569]">·</span>
                      <span className="text-[#F1F5F9]">{wake.wakeId}</span>
                      {wake.senderPeer && (
                        <>
                          <span className="text-[#475569]">·</span>
                          <span className="text-[#CBD5E1]">
                            {wake.senderPeer}
                            {wake.triggerEventId ? ` (${wake.triggerEventId})` : ''}
                            {wake.coalescedCount > 1 ? ` ×${wake.coalescedCount}` : ''}
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-x-3">
                      <span
                        className={
                          wake.engineUsed === 'zero-token-gate'
                            ? 'text-[#94A3B8]'
                            : 'text-[#10B981]'
                        }
                      >
                        {wake.modelLabel}
                      </span>
                      <span className="text-[#64748B]">{wake.latencyMs}ms</span>
                      <span
                        className={
                          wake.publishStatus === 'committed'
                            ? 'text-[#10B981]'
                            : wake.publishStatus === 'failed'
                              ? 'text-[#EF4444]'
                              : wake.publishStatus === 'dedup-suppressed'
                                ? 'text-[#F59E0B]'
                                : 'text-[#64748B]'
                        }
                      >
                        {wake.publishStatus === 'committed'
                          ? `PUBLISHED ${wake.publishedEventId ?? ''}${wake.publishedSeq ? ` · seq ${wake.publishedSeq}` : ''}`
                          : wake.publishStatus === 'dedup-suppressed'
                            ? 'DEDUP SUPPRESSED'
                            : wake.publishStatus === 'failed'
                              ? 'PUBLISH FAILED'
                              : wake.routingTier === 'tier0-gate'
                                ? 'GATED'
                                : 'OBSERVED'}
                      </span>
                    </div>
                  </div>

                  <p className="mt-1.5 font-mono text-xs leading-relaxed text-[#E2E8F0]">
                    {wake.outputText}
                  </p>

                  <div className="mt-1 flex flex-wrap items-baseline gap-x-3 text-[11px] text-[#64748B]">
                    <span>Decision: {wake.decisionSummary}</span>
                    {wake.assistantIntent && (
                      <span className="font-mono text-[#94A3B8]">
                        intent={wake.assistantIntent}
                      </span>
                    )}
                    {wake.admissionReceipt && (
                      <span className="font-mono tabular-nums">
                        <span
                          className={
                            wake.admissionReceipt.verdict === 'refused'
                              ? 'text-[#EF4444]'
                              : wake.admissionReceipt.verdict === 'rewritten'
                                ? 'text-[#F59E0B]'
                                : 'text-[#10B981]'
                          }
                        >
                          [{wake.admissionReceipt.verdict.toUpperCase()} ·{' '}
                          {wake.admissionReceipt.facets
                            .map((f) => {
                              const code =
                                f.facet === 'conceptual-opm'
                                  ? 'OPM'
                                  : f.facet === 'system-uml'
                                    ? 'UML'
                                    : f.facet === 'security-threat'
                                      ? 'SEC'
                                      : 'QUAL';
                              const mark =
                                f.status === 'pass' ? '✓' : f.status === 'rewritten' ? '↻' : '✕';
                              return `${code}${mark}`;
                            })
                            .join(' ')}{' '}
                          · rcpt:{wake.admissionReceipt.receiptDigest.slice(0, 8)}]
                        </span>
                      </span>
                    )}
                    {wake.evidenceSources && wake.evidenceSources.length > 0 && (
                      <span className="font-mono text-[#64748B]">
                        evidence=[{wake.evidenceSources.join(', ')}]
                      </span>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Live Runtime Console Output */}
      <div className="flex min-h-0 flex-1 flex-col bg-[#07090E] px-5 py-3.5">
        <div className="mb-2.5 flex items-baseline justify-between">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#94A3B8]">
            Runtime Event Stream
          </h2>
          <span className="font-mono text-[11px] tabular-nums text-[#64748B]">
            {logs.length} event{logs.length === 1 ? '' : 's'} buffered
          </span>
        </div>

        <div className="max-h-[220px] flex-1 overflow-y-auto font-mono text-[11px] leading-[1.6] tabular-nums">
          {logs.length === 0 ? (
            <div className="py-2 text-[#64748B]">Initializing container stream…</div>
          ) : (
            logs.slice(0, 60).map((line) => (
              <div
                key={line.id}
                className="grid grid-cols-[72px_118px_1fr] gap-x-3 border-b border-[#0E131D] py-1"
              >
                <span className="text-[#475569]">{formatUtc(line.at)}</span>
                <span className={`truncate uppercase ${logLevelColor(line.level)}`}>
                  {line.source}
                </span>
                <div className="min-w-0">
                  <span className="text-[#E2E8F0]">{line.message}</span>
                  {line.detail && (
                    <span className="ml-2 text-[#64748B]">{line.detail}</span>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
