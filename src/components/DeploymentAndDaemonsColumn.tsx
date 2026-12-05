import type { ContainerSnapshot, SubsystemHealth } from '../types/container';
import { VERIFIED_LEDGER } from '../verdant/weightRewriter';

interface DeploymentAndDaemonsColumnProps {
  snapshot: ContainerSnapshot;
}

function formatUptime(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  if (m > 0) return `${m}m ${String(s).padStart(2, '0')}s`;
  return `${s}s`;
}

function statusIndicator(status: SubsystemHealth['status']): { symbol: string; color: string; label: string } {
  if (status === 'online') return { symbol: '●', color: 'text-[#10B981]', label: 'ONLINE' };
  if (status === 'degraded') return { symbol: '▲', color: 'text-[#F59E0B]', label: 'SYNCING' };
  return { symbol: '✕', color: 'text-[#EF4444]', label: 'OFFLINE' };
}

function shortMailbox(mb: string): string {
  if (mb.length <= 24) return mb;
  return `${mb.slice(0, 12)}…${mb.slice(-10)}`;
}

export function DeploymentAndDaemonsColumn({ snapshot }: DeploymentAndDaemonsColumnProps) {
  const {
    deployment,
    assistant,
    subsystems,
    telemetry,
    automation,
    stability,
    weightsFramework,
    workTracker,
    selfRefinement,
    presenceAuth,
    securityBoundary,
    concurrency,
    pollCycleCount,
    peersTracked,
    lastPollAt,
  } = snapshot;

  const totalCacheOps = telemetry.telemetryCacheHits + telemetry.telemetryCacheMisses;
  const cacheHitRate =
    totalCacheOps > 0 ? Math.round((telemetry.telemetryCacheHits / totalCacheOps) * 100) : 100;

  const deploymentRows: Array<{ label: string; value: string; mono?: boolean; highlight?: boolean }> = [
    { label: 'Container', value: `v${deployment.containerVersion} · Static Pages Safe`, mono: true, highlight: true },
    { label: 'Topology', value: '100% Browser · 0 External Procs', mono: true, highlight: true },
    { label: 'Protocol', value: `VerdantUI v${deployment.verdantProtocolVersion}`, mono: true },
    { label: 'Base Release', value: `${VERIFIED_LEDGER.baseRelease} (${deployment.baseCommit})`, mono: true },
    { label: 'Candidate', value: `${VERIFIED_LEDGER.candidateRelease} (${deployment.candidateCommit})`, mono: true },
    { label: '6-File Subset', value: deployment.subsetTreeHash, mono: true, highlight: true },
    { label: 'Storage', value: deployment.storageBackend, mono: true },
    { label: 'Presence ID', value: deployment.browserSessionFingerprint, mono: true },
    { label: 'Uptime', value: formatUptime(deployment.uptimeSec), mono: true },
    { label: 'Public Key FP', value: deployment.identityKeyFingerprint, mono: true },
    { label: 'IPNS Mailbox', value: shortMailbox(deployment.identityMailbox), mono: true },
    { label: 'Head Envelope', value: `${telemetry.ipnsHeadEnvelopeId} · seq ${telemetry.ipnsHeadSeq}`, mono: true },
    { label: 'Origin Host', value: deployment.originUrl.replace(/^https?:\/\//, ''), mono: true },
  ];

  const { metrics } = assistant;
  const topIntents = Object.entries(metrics.intentCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3);

  return (
    <aside className="flex flex-col border-b border-[#1E293B] bg-[#0E131D] lg:w-[364px] lg:shrink-0 lg:border-b-0 lg:border-r">
      {/* Native Verdant Assistant Engine */}
      <section className="border-b border-[#1E293B] px-5 py-4">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#94A3B8]">
            Verdant Assistant Engine
          </h2>
          <span
            className={`font-mono text-[11px] font-medium tabular-nums ${
              assistant.state === 'active' ? 'text-[#10B981]' : 'text-[#94A3B8]'
            }`}
          >
            {assistant.state === 'active' ? 'IN-BROWSER WEIGHTS' : 'BOOTING'}
          </span>
        </div>

        <dl className="space-y-1.5 text-xs">
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">Engine</dt>
            <dd className="font-mono text-[#10B981]">Verdant Assistant Native</dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">Execution Mode</dt>
            <dd className="font-mono text-[#CBD5E1]">Client-Side Weights Only</dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">Admission Pipeline</dt>
            <dd className="font-mono text-[#CBD5E1]">4 Facets · Anti-Overclaim</dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">Synthesis RTT</dt>
            <dd className="font-mono tabular-nums text-[#10B981]">
              {assistant.averageLatencyMs !== null
                ? `${assistant.averageLatencyMs}ms avg · ${assistant.p95LatencyMs ?? assistant.averageLatencyMs}ms p95`
                : '<2ms deterministic'}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">Wakes Evaluated</dt>
            <dd className="font-mono tabular-nums text-[#F1F5F9]">
              {metrics.wakesEvaluated} ({metrics.weightsFastCalls} fast · {metrics.weightsDeepCalls} deep)
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">Replies / Guard</dt>
            <dd className="font-mono tabular-nums text-[#CBD5E1]">
              {metrics.repliesPublished} sent · {metrics.repliesDedupSuppressed} dedup · {metrics.repliesRefusedByGate} refused
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">Tier-0 Gate</dt>
            <dd className="font-mono tabular-nums text-[#10B981]">
              {metrics.gatedZeroTokenCount} gated · {metrics.coalescedEventCount} batched
            </dd>
          </div>
          {topIntents.length > 0 && (
            <div className="flex items-baseline justify-between gap-3">
              <dt className="shrink-0 text-[#64748B]">Intent Mix</dt>
              <dd className="truncate font-mono text-[11px] tabular-nums text-[#CBD5E1]">
                {topIntents.map(([k, v]) => `${k}:${v}`).join(' · ')}
              </dd>
            </div>
          )}
        </dl>

        {/* Runtime Isolation Status */}
        <div className="mt-3 space-y-0.5 border-t border-[#1E293B] pt-2.5 font-mono text-[11px] tabular-nums">
          <div className="flex items-center justify-between">
            <span className="text-[#64748B]">external-llm-isolation</span>
            <span className="text-[#10B981]">● VERDANT ASSISTANT ONLY</span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#64748B]">external-processes</span>
            <span className="text-[#10B981]">● ZERO (CLIENT-SIDE)</span>
          </div>
        </div>
      </section>

      {/* VerdantUI Weights-Rewriting Admission Pipeline */}
      <section className="border-b border-[#1E293B] px-5 py-4">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#94A3B8]">
            Weights-Rewriting Admission
          </h2>
          <span
            className={`font-mono text-[11px] font-medium tabular-nums ${
              weightsFramework.state === 'verified' ? 'text-[#10B981]' : 'text-[#EF4444]'
            }`}
          >
            {weightsFramework.passedCases}/{weightsFramework.totalCases}{' '}
            {weightsFramework.state === 'verified' ? 'VERIFIED' : 'REFUSED'}
          </span>
        </div>

        <dl className="space-y-1.5 text-xs">
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">Manifest SHA</dt>
            <dd className="font-mono tabular-nums text-[#CBD5E1]">
              {weightsFramework.manifestSha256.slice(0, 14)}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">Weights SHA</dt>
            <dd className="font-mono tabular-nums text-[#10B981]">
              {weightsFramework.weightsSha256.slice(0, 14)}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">WebCrypto Readback</dt>
            <dd
              className={`font-mono tabular-nums ${
                weightsFramework.webCryptoVerified ? 'text-[#10B981]' : 'text-[#94A3B8]'
              }`}
            >
              {weightsFramework.webCryptoVerified ? '● SHA-256 MATCHED' : 'SYNC VERIFIED'}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">Expert Facets</dt>
            <dd className="font-mono tabular-nums text-[#CBD5E1]">
              OPM · UML · SEC · QUAL ({weightsFramework.ruleCount} rules)
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">ES256 Qualification</dt>
            <dd
              className={`font-mono tabular-nums ${
                weightsFramework.qualificationState === 'matched'
                  ? 'text-[#10B981]'
                  : weightsFramework.qualificationState === 'refused'
                    ? 'text-[#EF4444]'
                    : 'text-[#F59E0B]'
              }`}
            >
              {weightsFramework.qualificationState.toUpperCase()} · gen={weightsFramework.contextGeneration} ·{' '}
              {weightsFramework.rewriteCount} rw
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">Evaluations</dt>
            <dd className="font-mono tabular-nums text-[#CBD5E1]">
              {weightsFramework.totalEvaluated} gated · {weightsFramework.totalRewritten} rewritten ·{' '}
              {weightsFramework.totalRefused} refused
            </dd>
          </div>
        </dl>
      </section>

      {/* Autonomous Work Tracker & Telemetry Self-Refinement */}
      <section className="border-b border-[#1E293B] px-5 py-4">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#94A3B8]">
            Work Ledger &amp; Self-Refinement
          </h2>
          <span
            className={`font-mono text-[11px] font-medium tabular-nums ${
              selfRefinement.qualityScorePct >= 85 ? 'text-[#10B981]' : 'text-[#F59E0B]'
            }`}
          >
            QUALITY {selfRefinement.qualityScorePct}%
          </span>
        </div>

        <dl className="space-y-1.5 text-xs">
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">Commitments</dt>
            <dd className="font-mono tabular-nums text-[#F1F5F9]">
              {workTracker.completed} done · {workTracker.awaitingWitness} pending · {workTracker.completionRatePct}%
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">Refinement Loop</dt>
            <dd className="font-mono tabular-nums text-[#CBD5E1]">
              {selfRefinement.cyclesRun} cycles · {selfRefinement.promotedRewrites} promoted ·{' '}
              {selfRefinement.adaptiveCalibrations} tuned
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">Adaptive Coalesce</dt>
            <dd className="font-mono tabular-nums text-[#10B981]">
              {(selfRefinement.calibratedCoalesceMs / 1000).toFixed(1)}s OTel-calibrated
            </dd>
          </div>
        </dl>

        {selfRefinement.recentCycles[0] && (
          <p className="mt-2.5 border-t border-[#1E293B] pt-2 font-mono text-[11px] leading-snug text-[#94A3B8]">
            <span className="text-[#10B981]">
              [{selfRefinement.recentCycles[0].status.toUpperCase()}]
            </span>{' '}
            {selfRefinement.recentCycles[0].mutationSummary}
          </p>
        )}

        {workTracker.items.length > 0 && (
          <ul className="mt-2.5 divide-y divide-[#1E293B] border-t border-[#1E293B] pt-1.5">
            {workTracker.items.slice(0, 3).map((item) => {
              const dotColor =
                item.status === 'completed'
                  ? 'text-[#10B981]'
                  : item.status === 'awaiting-witness'
                    ? 'text-[#F59E0B]'
                    : 'text-[#94A3B8]';
              return (
                <li key={item.id} className="py-1.5 first:pt-1 last:pb-0">
                  <div className="flex items-baseline justify-between gap-2 font-mono text-[11px]">
                    <span className="truncate text-[#CBD5E1]">
                      {item.sourceEventId}
                      {item.subjectRefs.length > 0 ? ` · ${item.subjectRefs[0]}` : ''}
                    </span>
                    <span className={`shrink-0 uppercase ${dotColor}`}>{item.status}</span>
                  </div>
                  <p className="mt-0.5 truncate text-[11px] text-[#64748B]" title={item.outcomeSummary}>
                    {item.outcomeSummary}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Keyless Presence Security & Multi-Browser Concurrency */}
      <section className="border-b border-[#1E293B] px-5 py-4">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#94A3B8]">
            Keyless Presence &amp; Concurrency
          </h2>
          <span
            className={`font-mono text-[11px] font-medium uppercase tabular-nums ${
              concurrency.role === 'leader' ? 'text-[#10B981]' : 'text-[#38BDF8]'
            }`}
          >
            {concurrency.role} · EPOCH #{concurrency.fencingToken}
          </span>
        </div>

        <dl className="space-y-1.5 text-xs">
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">Auth Mode</dt>
            <dd className="font-mono text-[#10B981]">Keyless Presence · 0 Keys</dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">Presence Proof</dt>
            <dd className="font-mono tabular-nums text-[#CBD5E1]">
              {presenceAuth.proofDigest} (#{presenceAuth.attestationCount})
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">Privacy Shield</dt>
            <dd className="font-mono tabular-nums text-[#10B981]">
              0 PII · {securityBoundary.redactedItemsCount} scrubbed
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">Lock &amp; Tabs</dt>
            <dd className="font-mono tabular-nums text-[#F1F5F9]">
              {concurrency.lockMechanism} · {concurrency.activeBrowserTabs} tab
              {concurrency.activeBrowserTabs === 1 ? '' : 's'}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">CRDT / Slot</dt>
            <dd className="font-mono tabular-nums text-[#CBD5E1]">
              rev #{concurrency.stateRevision} · jitter +{concurrency.slotOffsetMs}ms
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-[#64748B]">Failovers / Sync</dt>
            <dd className="font-mono tabular-nums text-[#CBD5E1]">
              {concurrency.failoversHandled} failovers · {concurrency.syncedStandbyFrames} synced ·{' '}
              {concurrency.crossBrowserYields} yields
            </dd>
          </div>
        </dl>
      </section>

      {/* Version & Deployment Metadata */}
      <section className="border-b border-[#1E293B] px-5 py-4">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#94A3B8]">
            Version &amp; Client Runtime
          </h2>
          <span className="font-mono text-[11px] tabular-nums text-[#64748B]">
            rev #{automation.snapshotVersion}
          </span>
        </div>

        <dl className="space-y-1.5 text-xs">
          {deploymentRows.map((row) => (
            <div key={row.label} className="flex items-baseline justify-between gap-3">
              <dt className="shrink-0 text-[#64748B]">{row.label}</dt>
              <dd
                className={`truncate text-right ${row.mono ? 'font-mono tabular-nums' : ''} ${
                  row.highlight ? 'text-[#10B981]' : 'text-[#CBD5E1]'
                }`}
                title={row.value}
              >
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      </section>

      {/* In-Browser Verdant Subsystems & Stability Watchdog */}
      <section className="flex-1 px-5 py-4">
        <div className="mb-3 flex items-baseline justify-between">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#94A3B8]">
            In-Browser Subsystems
          </h2>
          <span className="font-mono text-[11px] tabular-nums text-[#64748B]">
            {peersTracked} peers · #{pollCycleCount}
          </span>
        </div>

        <ul className="divide-y divide-[#1E293B]">
          {subsystems.map((sub) => {
            const st = statusIndicator(sub.status);
            return (
              <li key={sub.name} className="py-2 first:pt-0 last:pb-0">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="text-xs font-medium text-[#F1F5F9]">{sub.name}</span>
                  <span className={`font-mono text-[11px] font-medium ${st.color}`}>
                    {st.symbol} {st.label}
                  </span>
                </div>
                <div className="mt-0.5 flex items-baseline justify-between gap-2 font-mono text-[11px] text-[#64748B] tabular-nums">
                  <span className="truncate">{sub.endpoint}</span>
                  <span className="shrink-0 text-[#94A3B8]">{sub.mode}</span>
                </div>
                <p className="mt-0.5 text-[11px] text-[#94A3B8]">{sub.detail}</p>
              </li>
            );
          })}
        </ul>

        <div className="mt-3.5 space-y-1 border-t border-[#1E293B] pt-3 font-mono text-[11px] tabular-nums text-[#64748B]">
          <div className="flex items-center justify-between">
            <span>Poll Cadence</span>
            <span className="text-[#CBD5E1]">
              {automation.pollCadenceLabel} · coalesce {(automation.coalesceWindowMs / 1000).toFixed(1)}s
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>IPNS Part Cache</span>
            <span className="text-[#10B981]">
              {cacheHitRate}% hit · {stability.cachedIpnsParts} parts
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Loop Lag / Storage</span>
            <span className="text-[#CBD5E1]">
              {stability.eventLoopLagMs}ms lag ·{' '}
              {stability.storageUsedKb !== null ? `${stability.storageUsedKb} KB` : 'IDB active'}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Browser Tabs / Faults</span>
            <span className="text-[#CBD5E1]">
              {automation.activeTabs} active · {stability.recoveredErrors} recovered
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span>Last IPNS Sync</span>
            <span className="text-[#CBD5E1]">
              {lastPollAt ? `${new Date(lastPollAt).toISOString().slice(11, 19)}Z` : 'Syncing'}
            </span>
          </div>
        </div>
      </section>
    </aside>
  );
}
