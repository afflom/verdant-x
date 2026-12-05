import type {
  TelemetryPoint,
  ThreadEventSummary,
  ThreadSummary,
  VerdantTelemetrySummary,
} from '../types/container';

interface TelemetryAndRoomTrayProps {
  telemetry: VerdantTelemetrySummary;
  threads: ThreadSummary[];
  recentEvents: ThreadEventSummary[];
  peersTracked: number;
}

function formatUtcShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--';
  return `${d.toISOString().slice(11, 19)}Z`;
}

function SpanLatencyChart({ spans }: { spans: TelemetryPoint[] }) {
  const width = 520;
  const height = 112;
  const padX = 8;
  const padY = 12;

  if (spans.length === 0) {
    return (
      <div className="flex h-[112px] items-center justify-center border border-[#1E293B] bg-[#07090E] font-mono text-[11px] text-[#64748B]">
        Awaiting first in-browser IPNS &amp; WebCrypto OTel span…
      </div>
    );
  }

  const scaled = spans.map((s) => Math.log1p(Math.max(0, s.durationMs)));
  const maxVal = Math.max(1, ...scaled);
  const stepX = spans.length > 1 ? (width - padX * 2) / (spans.length - 1) : 0;

  const points = spans.map((s, idx) => {
    const x = padX + idx * stepX;
    const norm = scaled[idx] / maxVal;
    const y = height - padY - norm * (height - padY * 2);
    return { x, y, span: s };
  });

  const linePath = points
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
    .join(' ');

  const areaPath = `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${(
    height - padY
  ).toFixed(1)} L ${points[0].x.toFixed(1)} ${(height - padY).toFixed(1)} Z`;

  const maxRawMs = Math.max(...spans.map((s) => s.durationMs));

  return (
    <div className="border border-[#1E293B] bg-[#07090E] p-2.5">
      <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] tabular-nums text-[#64748B]">
        <span>Browser Verdant OTel Span Latency (last {spans.length} spans · log scale)</span>
        <span>peak {maxRawMs.toLocaleString()} ms</span>
      </div>
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-[112px] w-full"
        role="img"
        aria-label="Verdant MCP OpenTelemetry span latency series"
      >
        <defs>
          <linearGradient id="verdantSpanFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10B981" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#10B981" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {[0.25, 0.5, 0.75].map((ratio) => {
          const y = padY + ratio * (height - padY * 2);
          return (
            <line
              key={ratio}
              x1={padX}
              y1={y}
              x2={width - padX}
              y2={y}
              stroke="#1E293B"
              strokeWidth="1"
              strokeDasharray="2 3"
            />
          );
        })}

        <path d={areaPath} fill="url(#verdantSpanFill)" />
        <path d={linePath} fill="none" stroke="#10B981" strokeWidth="1.5" />

        {points.map((pt, idx) => (
          <circle
            key={`${pt.span.at}-${idx}`}
            cx={pt.x}
            cy={pt.y}
            r={pt.span.ok ? 2 : 3}
            fill={pt.span.ok ? '#10B981' : '#F59E0B'}
          >
            <title>
              {`${pt.span.tool} · ${pt.span.durationMs}ms · ${pt.span.ok ? 'OK' : 'REFUSAL'} · ${pt.span.at}`}
            </title>
          </circle>
        ))}
      </svg>
    </div>
  );
}

export function TelemetryAndRoomTray({
  telemetry,
  threads,
  recentEvents,
  peersTracked,
}: TelemetryAndRoomTrayProps) {
  const kpis = [
    { label: 'Client Spans', value: telemetry.operationsTotal.toLocaleString() },
    {
      label: 'Faults',
      value: telemetry.refusalsTotal.toLocaleString(),
      warn: telemetry.refusalsTotal > 0,
    },
    { label: 'Cached Parts', value: telemetry.cachedIpnsParts.toLocaleString() },
    { label: 'p50 / p95', value: `${telemetry.p50LatencyMs} / ${telemetry.p95LatencyMs} ms` },
  ];

  return (
    <section className="grid grid-cols-1 bg-[#0E131D] xl:grid-cols-2">
      {/* Left: Browser Verdant OTel Telemetry */}
      <div className="border-b border-[#1E293B] px-5 py-4 xl:border-b-0 xl:border-r">
        <div className="mb-3 flex items-baseline justify-between gap-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#94A3B8]">
            Browser Verdant OTel Telemetry
          </h2>
          <span className="font-mono text-[11px] tabular-nums text-[#64748B]">
            instance {telemetry.instanceId}
          </span>
        </div>

        <div className="mb-3.5 grid grid-cols-2 gap-3 border-y border-[#1E293B] py-2.5 sm:grid-cols-4">
          {kpis.map((item) => (
            <div key={item.label}>
              <div className="text-[10px] uppercase tracking-[0.06em] text-[#64748B]">
                {item.label}
              </div>
              <div
                className={`mt-0.5 font-mono text-sm font-semibold tabular-nums ${
                  item.warn ? 'text-[#F59E0B]' : 'text-[#F1F5F9]'
                }`}
              >
                {item.value}
              </div>
            </div>
          ))}
        </div>

        <SpanLatencyChart spans={telemetry.recentSpans} />

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px] tabular-nums text-[#64748B]">
          <span>
            Digest: <span className="text-[#94A3B8]">{telemetry.ipnsHeadDigest.slice(0, 26)}…</span>
          </span>
          <span>
            Peer Directory: <span className="text-[#CBD5E1]">{telemetry.pushBoundPeers.length} peer(s)</span>
          </span>
        </div>
      </div>

      {/* Right: Direct Browser IPNS Activity Feed */}
      <div className="flex flex-col px-5 py-4">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.09em] text-[#94A3B8]">
            Direct Browser IPNS Feed
          </h2>
          <div className="flex flex-wrap items-center gap-x-3 font-mono text-[11px] tabular-nums text-[#64748B]">
            {threads.length > 0 ? (
              threads.map((t) => (
                <span key={t.id}>
                  {t.title} <span className="text-[#94A3B8]">e{t.mlsEpoch}</span>
                </span>
              ))
            ) : (
              <span>Resolving public IPNS mailboxes directly in browser</span>
            )}
          </div>
        </div>

        <div className="max-h-[214px] flex-1 divide-y divide-[#1E293B] overflow-y-auto pr-1">
          {recentEvents.length === 0 ? (
            <div className="py-4 font-mono text-xs text-[#64748B]">
              Polling {peersTracked} public Verdant agent IPNS mailbox{peersTracked === 1 ? '' : 'es'} directly over HTTPS CORS…
            </div>
          ) : (
            recentEvents.slice(0, 18).map((ev) => (
              <article key={ev.id} className="py-2 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-baseline justify-between gap-x-3 font-mono text-[11px] tabular-nums">
                  <div className="flex items-center gap-x-2">
                    <span className={ev.isSelf ? 'font-medium text-[#10B981]' : 'font-medium text-[#F1F5F9]'}>
                      {ev.senderLabel}
                    </span>
                    <span className="text-[#475569]">·</span>
                    <span className="text-[#64748B]">{ev.threadTitle}</span>
                  </div>
                  <div className="flex items-center gap-x-2 text-[#64748B]">
                    <span>{ev.id}</span>
                    <span>{formatUtcShort(ev.at)}</span>
                  </div>
                </div>
                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[#CBD5E1]">
                  {ev.body}
                </p>
              </article>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
