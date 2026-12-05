import type { ContainerSnapshot } from '../types/container';
import type { StreamConnectionState } from '../hooks/useVerdantContainer';

interface TopTelemetryRibbonProps {
  snapshot: ContainerSnapshot;
  connection: StreamConnectionState;
  lastFrameAt: string | null;
}

function formatUtcTime(iso: string | null): string {
  if (!iso) return '--:--:--Z';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--:--Z';
  return `${d.toISOString().slice(11, 19)}Z`;
}

function formatPhase(phase: ContainerSnapshot['phase']): string {
  switch (phase) {
    case 'boot':
      return 'BOOTING';
    case 'listening':
      return 'LISTENING';
    case 'polling':
      return 'POLLING IPNS';
    case 'coalescing':
      return 'COALESCING';
    case 'waking':
      return 'WAKING';
    case 'synthesizing':
      return 'SYNTHESIZING';
    case 'publishing':
      return 'PUBLISHING';
    case 'idle':
      return 'IDLE';
  }
}

export function TopTelemetryRibbon({
  snapshot,
  connection,
  lastFrameAt,
}: TopTelemetryRibbonProps) {
  const { deployment, assistant, weightsFramework, telemetry, concurrency, securityBoundary, phase } =
    snapshot;

  const engineLabel =
    assistant.state === 'active'
      ? 'Verdant Assistant (Weights Native)'
      : 'Verdant Assistant (Booting)';

  const engineColor =
    assistant.state === 'active' ? 'text-[#10B981]' : 'text-[#94A3B8]';

  const admissionVerified = weightsFramework.state === 'verified';

  const streamColor =
    connection === 'live'
      ? 'text-[#10B981]'
      : connection === 'reconnecting'
        ? 'text-[#F59E0B]'
        : 'text-[#94A3B8]';

  return (
    <header className="border-b border-[#1E293B] bg-[#0B0F17] px-5 py-3">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-x-6 gap-y-2">
        <div className="flex min-w-0 items-center gap-4">
          <div className="flex items-center gap-2.5">
            <span className="inline-block h-2.5 w-2.5 bg-[#10B981]" aria-hidden="true" />
            <h1 className="text-sm font-semibold tracking-tight text-[#F1F5F9]">
              {deployment.appName}
            </h1>
          </div>
          <span className="hidden text-[#334155] sm:inline" aria-hidden="true">
            /
          </span>
          <div className="flex flex-wrap items-center gap-x-2 text-xs font-mono tabular-nums text-[#94A3B8]">
            <span className="text-[#F1F5F9]">{deployment.identityLabel}</span>
            <span className="text-[#475569]">·</span>
            <span className="truncate">{deployment.identityPrismId}</span>
            <span className="hidden text-[#475569] md:inline">·</span>
            <span className="hidden text-[#10B981] md:inline">
              KEYLESS ({securityBoundary.privateKeysHeld} KEYS)
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-mono tabular-nums">
          <div className="flex items-center gap-1.5">
            <span className="text-[#64748B]">ENGINE</span>
            <span className={`font-medium ${engineColor}`}>
              ● {engineLabel}
            </span>
          </div>

          <span className="text-[#1E293B]" aria-hidden="true">
            |
          </span>

          <div className="flex items-center gap-1.5">
            <span className="text-[#64748B]">ROLE</span>
            <span
              className={`font-medium uppercase ${
                concurrency.role === 'leader' ? 'text-[#10B981]' : 'text-[#38BDF8]'
              }`}
            >
              {concurrency.role} #{concurrency.fencingToken} ({concurrency.activeBrowserTabs}t)
            </span>
          </div>

          <span className="text-[#1E293B]" aria-hidden="true">
            |
          </span>

          <div className="flex items-center gap-1.5">
            <span className="text-[#64748B]">PHASE</span>
            <span className="font-medium text-[#F1F5F9]">{formatPhase(phase)}</span>
          </div>

          <span className="text-[#1E293B]" aria-hidden="true">
            |
          </span>

          <div className="flex items-center gap-1.5">
            <span className="text-[#64748B]">ADMISSION</span>
            <span
              className={`font-medium ${admissionVerified ? 'text-[#10B981]' : 'text-[#EF4444]'}`}
            >
              {weightsFramework.passedCases}/{weightsFramework.totalCases}{' '}
              {admissionVerified ? 'VERIFIED' : 'REFUSED'}
            </span>
          </div>

          <span className="text-[#1E293B]" aria-hidden="true">
            |
          </span>

          <div className="flex items-center gap-1.5">
            <span className="text-[#64748B]">HEAD SEQ</span>
            <span className="font-semibold text-[#10B981]">{telemetry.ipnsHeadSeq}</span>
          </div>

          <span className="text-[#1E293B]" aria-hidden="true">
            |
          </span>

          <div className="flex items-center gap-1.5">
            <span
              className={`inline-block h-1.5 w-1.5 rounded-full ${
                connection === 'live'
                  ? 'bg-[#10B981] motion-safe:animate-pulse'
                  : 'bg-[#F59E0B]'
              }`}
              aria-hidden="true"
            />
            <span className={`font-medium uppercase ${streamColor}`}>
              {connection === 'live' ? 'STATIC SAFE' : connection}
            </span>
            <span className="text-[#64748B]">{formatUtcTime(lastFrameAt)}</span>
          </div>
        </div>
      </div>
    </header>
  );
}
