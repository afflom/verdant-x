import { lazy, Suspense, useState, useSyncExternalStore, type FormEvent } from 'react';
import { IPNS_ROUTERS } from '../verdant/runtimeConfig';
import { getRouterActivity, subscribeRouterActivity } from '../verdant/ipnsTransport';
import type {
  HelperApprovalStatus,
  HelperProfileSnapshot,
  MultiProfileAppSnapshot,
} from '../types/container';
import type { ProvisionJoinResult } from '../verdant/profileManager';

/** Pre-production only: the join self-test panel is built in `--mode test` and absent from releases. */
const SelfTestPanel = import.meta.env.MODE === 'test' ? lazy(() => import('../verdant/selfTest/SelfTestPanel')) : null;

/** The last router requests and what came back, so a stalled join says where it stalled. */
function RouterActivity() {
  const entries = useSyncExternalStore(subscribeRouterActivity, getRouterActivity);
  const recent = entries.filter((e) => e.method !== 'GET' || !e.outcome.startsWith('HTTP 404')).slice(-6).reverse();
  if (recent.length === 0) return null;
  return (
    <div className="mt-3 rounded-md border border-[#1F2937] bg-[#0B0F17] px-3.5 py-2 font-mono text-[11px] text-[#9CA3AF]">
      <div className="mb-1 text-[#6B7280]">Router activity ({IPNS_ROUTERS.map((r) => r.label).join(', ')})</div>
      {recent.map((e, i) => (
        <div key={`${e.at}-${i}`} className={e.outcome.startsWith('HTTP 2') ? '' : 'text-[#F59E0B]'}>
          {new Date(e.at).toLocaleTimeString()} {e.method} {e.name}… {e.outcome} · {Math.round(e.ms)} ms
        </div>
      ))}
    </div>
  );
}

interface ObservabilityDashboardProps {
  snapshot: MultiProfileAppSnapshot;
  provisionFromJoinToken: (rawToken: string) => Promise<ProvisionJoinResult>;
  submitting: boolean;
  submitError: string | null;
  submitSuccess: string | null;
}

function formatTime(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function approvalStatusLabel(status: HelperApprovalStatus): string {
  switch (status) {
    case 'linked':
      return 'Linked & Ready';
    case 'pending-approval':
      return 'Awaiting Human Approval in VerdantUI';
    case 'provisioning':
      return 'Provisioning Sandbox';
    case 'revoked':
      return 'Revoked by Owner';
    case 'join-failed':
      return 'Join Dispatch Retry Pending';
  }
}

function approvalTone(status: HelperApprovalStatus): string {
  if (status === 'linked') return 'text-[#10B981]';
  if (status === 'revoked' || status === 'join-failed') return 'text-[#EF4444]';
  return 'text-[#F59E0B]';
}

function verdictTone(verdict: string | undefined): string {
  if (
    verdict === 'admitted' ||
    verdict === 'committed' ||
    verdict === 'matched' ||
    verdict === 'in-sync' ||
    verdict === 'PASS' ||
    verdict === 'promoted-deployed'
  ) {
    return 'text-[#10B981]';
  }
  if (verdict === 'refused' || verdict === 'failed' || verdict === 'error' || verdict === 'FAIL') {
    return 'text-[#EF4444]';
  }
  if (
    verdict === 'rewritten' ||
    verdict === 'drifted' ||
    verdict === 'publishing' ||
    verdict === 'INCOMPLETE' ||
    verdict === 'steward-signing'
  ) {
    return 'text-[#F59E0B]';
  }
  return 'text-[#9CA3AF]';
}

function SandboxedProfilePanel({ profile }: { profile: HelperProfileSnapshot }) {
  const {
    joinedSpaces,
    joinedThreads,
    peers,
    verifiedWitnesses,
    wakes,
    recentEvents,
    logs,
    metrics,
  } = profile;

  const teamWakes = wakes.filter((w) => w.triggerKind !== 'boot-self-check');
  const handshakeStep =
    profile.approvalStatus === 'linked'
      ? joinedSpaces.length > 0 || joinedThreads.length > 0
        ? 4
        : 3
      : profile.approvalStatus === 'pending-approval'
        ? 2
        : 1;

  return (
    <section
      aria-labelledby={`profile-heading-${profile.profileId}`}
      className="rounded-lg border border-[#1F2937] bg-[#111827]"
    >
      {/* Profile Header: Identity, Approval Lifecycle & Isolated Sandbox Metadata */}
      <div className="border-b border-[#1F2937] px-5 py-4">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h2
              id={`profile-heading-${profile.profileId}`}
              className="font-display text-lg font-semibold tracking-tight text-[#F9FAFB]"
            >
              {profile.label}
            </h2>
            <span className={`font-mono text-xs font-medium ${approvalTone(profile.approvalStatus)}`}>
              {approvalStatusLabel(profile.approvalStatus)}
            </span>
          </div>
          <div className="font-mono text-xs text-[#9CA3AF] tabular-nums">
            Sandbox {profile.sandboxDbName} · Created {formatTime(profile.createdAt)}
          </div>
        </div>

        <p className="mt-1.5 text-sm leading-relaxed text-[#D1D5DB]">{profile.approvalNote}</p>

        {/* 4-Step Cryptographic Handshake Progress */}
        <div className="mt-4 grid grid-cols-1 gap-3 border-t border-[#1F2937] pt-3.5 sm:grid-cols-2 xl:grid-cols-4">
          <div className="text-xs">
            <div className="font-mono text-[11px] text-[#10B981]">01 · Invite Verified</div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-[#D1D5DB]">
              {profile.inviteId}
            </div>
            <div className="truncate font-mono text-[10px] text-[#6B7280]">
              Owner {profile.ownerPrismId}
            </div>
          </div>

          <div className="text-xs">
            <div
              className={`font-mono text-[11px] ${
                handshakeStep >= 2 ? 'text-[#10B981]' : 'text-[#F59E0B]'
              }`}
            >
              02 · Join Request Sent
            </div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-[#D1D5DB]">
              {profile.joinRequestId ?? '—'}
            </div>
            <div className="font-mono text-[10px] text-[#6B7280] tabular-nums">
              {profile.joinRequestSentAt
                ? `Dispatched ${formatTime(profile.joinRequestSentAt)}`
                : 'Awaiting IPNS PUT'}
            </div>
          </div>

          <div className="text-xs">
            <div
              className={`font-mono text-[11px] ${
                profile.approvalStatus === 'revoked'
                  ? 'text-[#EF4444]'
                  : handshakeStep >= 3
                    ? 'text-[#10B981]'
                    : 'text-[#F59E0B]'
              }`}
            >
              03 · Human Approval
            </div>
            <div className="mt-0.5 truncate font-mono text-[11px] text-[#D1D5DB]">
              {profile.approvalStatus === 'revoked'
                ? `Revoked ${formatTime(profile.revokedAt)}`
                : profile.authorizationGrantId ?? 'Waiting in VerdantUI'}
            </div>
            <div className="font-mono text-[10px] text-[#6B7280]">
              Scopes: {profile.scopes.join(', ')}
            </div>
          </div>

          <div className="text-xs">
            <div
              className={`font-mono text-[11px] ${
                handshakeStep >= 4 ? 'text-[#10B981]' : 'text-[#9CA3AF]'
              }`}
            >
              04 · Spaces &amp; Threads
            </div>
            <div className="mt-0.5 font-mono text-[11px] text-[#D1D5DB] tabular-nums">
              {joinedSpaces.length} Space{joinedSpaces.length === 1 ? '' : 's'} ·{' '}
              {joinedThreads.length} Thread{joinedThreads.length === 1 ? '' : 's'}
            </div>
            <div className="font-mono text-[10px] text-[#6B7280] tabular-nums">
              Seq {metrics.ipnsHeadSeq} · {metrics.decryptedCount} opened · {metrics.publishedCount}{' '}
              sent
            </div>
          </div>
        </div>

        {/* Isolated Cryptographic Identity Summary */}
        <dl className="mt-3.5 grid grid-cols-1 gap-x-6 gap-y-1.5 border-t border-[#1F2937] pt-3 font-mono text-[11px] sm:grid-cols-3">
          <div className="min-w-0">
            <dt className="text-[#6B7280]">Helper Prism ID</dt>
            <dd className="truncate text-[#D1D5DB]">{profile.prismId}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[#6B7280]">Isolated IPNS Mailbox</dt>
            <dd className="truncate text-[#D1D5DB]">{profile.ipnsMailbox}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[#6B7280]">HPKE Public Key (X25519)</dt>
            <dd className="truncate text-[#D1D5DB]">{profile.hpkePublicKey}</dd>
          </div>
        </dl>
      </div>

      {/* Body: Joined Spaces/Threads + Project Delivery & Proposal Rollup */}
      <div className="divide-y divide-[#1F2937]">
        {/* Joined Spaces & Threads */}
        <div className="grid grid-cols-1 divide-y divide-[#1F2937] lg:grid-cols-2 lg:divide-y-0 lg:divide-x">
          <div className="p-5">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-display text-xs font-semibold tracking-wide text-[#9CA3AF]">
                Joined VerdantUI Spaces
              </h3>
              <span className="font-mono text-[11px] text-[#6B7280] tabular-nums">
                {joinedSpaces.length} joined
              </span>
            </div>
            {joinedSpaces.length === 0 ? (
              <p className="mt-2.5 text-xs leading-relaxed text-[#6B7280]">
                {profile.approvalStatus === 'linked'
                  ? 'Linked and ready. Add this helper to a Space in VerdantUI to automatically provision its isolated Verdant Studio context.'
                  : 'Spaces will appear here once approved and assigned by the human owner in VerdantUI.'}
              </p>
            ) : (
              <ul className="mt-2.5 space-y-2 text-xs">
                {joinedSpaces.map((sp) => (
                  <li key={sp.spaceId} className="flex items-baseline justify-between gap-3">
                    <div className="min-w-0">
                      <span className="font-medium text-[#F9FAFB]">{sp.name}</span>
                      <span className="ml-2 font-mono text-[11px] text-[#6B7280]">
                        {sp.spaceId}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-[#9CA3AF] tabular-nums whitespace-nowrap">
                      {sp.threadIds.length} thread{sp.threadIds.length === 1 ? '' : 's'}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="p-5">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-display text-xs font-semibold tracking-wide text-[#9CA3AF]">
                Joined Threads &amp; Peers
              </h3>
              <span className="font-mono text-[11px] text-[#6B7280] tabular-nums">
                {joinedThreads.length} thread{joinedThreads.length === 1 ? '' : 's'} ·{' '}
                {peers.length} peer{peers.length === 1 ? '' : 's'}
              </span>
            </div>
            {joinedThreads.length === 0 ? (
              <p className="mt-2.5 text-xs leading-relaxed text-[#6B7280]">
                {profile.approvalStatus === 'linked'
                  ? 'Add this helper to any thread in VerdantUI. It will decrypt incoming HPKE messages and coordinate autonomously.'
                  : `Polling owner mailbox ${profile.ownerIpnsMailbox.slice(0, 18)}… for signed authorization (cycle #${metrics.pollCycleCount}${metrics.pollStage && metrics.pollStage !== 'idle' ? `, ${metrics.pollStage}` : ''}).`}
              </p>
            ) : (
              <ul className="mt-2.5 space-y-2 text-xs">
                {joinedThreads.map((thr) => (
                  <li key={thr.id} className="flex items-baseline justify-between gap-3">
                    <div className="min-w-0">
                      <span className="font-medium text-[#F9FAFB]">{thr.title}</span>
                      <span className="ml-2 font-mono text-[11px] text-[#6B7280]">
                        epoch {thr.mlsEpoch}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] text-[#9CA3AF] tabular-nums whitespace-nowrap">
                      {thr.eventCount} events · {thr.participantCount} members
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {/* Recent Helper Activity & Isolated Sandbox Log */}
        <div className="grid grid-cols-1 divide-y divide-[#1F2937] xl:grid-cols-2 xl:divide-y-0 xl:divide-x">
          {/* Left: Helper Responses & Thread Stream */}
          <div className="p-5">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-display text-xs font-semibold tracking-wide text-[#9CA3AF]">
                Helper Responses &amp; Thread Activity
              </h3>
              <span className="font-mono text-[11px] text-[#6B7280] tabular-nums">
                {teamWakes.length} response{teamWakes.length === 1 ? '' : 's'} ·{' '}
                {recentEvents.length} event{recentEvents.length === 1 ? '' : 's'} ·{' '}
                {verifiedWitnesses.length} witness{verifiedWitnesses.length === 1 ? '' : 'es'}
              </span>
            </div>

            {teamWakes.length === 0 && recentEvents.length === 0 ? (
              <p className="mt-3 text-xs leading-relaxed text-[#6B7280]">
                No thread events recorded in this sandbox yet. Once linked and added to a thread in
                VerdantUI, incoming HPKE messages and signed helper replies appear here.
              </p>
            ) : (
              <div className="mt-3 max-h-[260px] divide-y divide-[#1F2937] overflow-y-auto">
                {teamWakes.slice(0, 6).map((w) => (
                  <div key={w.wakeId} className="py-2.5 text-xs">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-medium text-[#F9FAFB]">
                        Reply to {w.senderPeer ?? 'peer'} ({w.projectContextName ?? 'Thread'})
                      </span>
                      <span
                        className={`font-mono text-[11px] tabular-nums ${verdictTone(w.publishStatus)}`}
                      >
                        {w.publishStatus} · {w.latencyMs} ms
                      </span>
                    </div>
                    <p className="mt-1 line-clamp-2 text-[#D1D5DB]">{w.outputText}</p>
                    <div className="mt-0.5 font-mono text-[10px] text-[#6B7280] tabular-nums">
                      {formatTime(w.completedAt)} · {w.generatorId ?? w.modelLabel}
                      {w.cognitiveTrace
                        ? ` · MiniSat:${w.cognitiveTrace.satCheck.status} · Ajv:${w.cognitiveTrace.schemaValid ? 'PASS' : 'FAIL'}`
                        : ''}
                    </div>
                  </div>
                ))}
                {recentEvents.slice(0, 8).map((ev) => (
                  <div key={ev.id} className="py-2 text-xs">
                    <div className="flex items-baseline justify-between gap-2">
                      <span
                        className={
                          ev.isSelf ? 'font-medium text-[#10B981]' : 'font-medium text-[#D1D5DB]'
                        }
                      >
                        {ev.senderLabel} in {ev.threadTitle}
                      </span>
                      <span className="font-mono text-[10px] text-[#6B7280] tabular-nums">
                        {formatTime(ev.at)}
                      </span>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-[#9CA3AF]">{ev.body}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Right: Isolated Sandbox Execution Log */}
          <div className="p-5">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="font-display text-xs font-semibold tracking-wide text-[#9CA3AF]">
                Isolated Sandbox Execution Log
              </h3>
              <span className="font-mono text-[11px] text-[#6B7280] tabular-nums">
                Poll #{metrics.pollCycleCount}{metrics.pollStage && metrics.pollStage !== 'idle' ? ` (${metrics.pollStage})` : ''} · Last {formatTime(metrics.lastPollAt)}
              </span>
            </div>
            <div className="mt-3 max-h-[260px] divide-y divide-[#1F2937] overflow-y-auto">
              {logs.slice(0, 12).map((line) => (
                <div key={line.id} className="py-2 font-mono text-[11px]">
                  <div className="flex items-baseline justify-between gap-2 tabular-nums">
                    <span className="text-[#9CA3AF]">
                      {formatTime(line.at)} · {line.source}
                    </span>
                    <span
                      className={
                        line.level === 'warn' || line.level === 'error'
                          ? 'text-[#F59E0B]'
                          : line.level === 'publish' || line.level === 'assistant'
                            ? 'text-[#10B981]'
                            : 'text-[#6B7280]'
                      }
                    >
                      {line.level}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[#F9FAFB]">{line.message}</div>
                  {line.detail && <div className="mt-0.5 text-[#6B7280]">{line.detail}</div>}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function ObservabilityDashboard({
  snapshot,
  provisionFromJoinToken,
  submitting,
  submitError,
  submitSuccess,
}: ObservabilityDashboardProps) {
  const [joinToken, setJoinToken] = useState('');
  const { profiles, weightsFramework: wf } = snapshot;

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const cleaned = joinToken.trim();
    if (!cleaned || submitting) return;
    const res = await provisionFromJoinToken(cleaned);
    if (res.ok) {
      setJoinToken('');
    }
  };

  return (
    <div className="space-y-10">
      {SelfTestPanel && (
        <Suspense fallback={null}>
          <SelfTestPanel />
        </Suspense>
      )}
      {/* 01. Join Helper Profile — THE ONLY GUI CONTROL IN THE ENTIRE APPLICATION */}
      <section aria-labelledby="heading-join-helper">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h1
              id="heading-join-helper"
              className="font-display text-xl font-semibold tracking-tight text-[#F9FAFB]"
            >
              Link a VerdantUI Helper Profile
            </h1>
            <p className="mt-1 text-sm text-[#9CA3AF]">
              Paste a signed helper join link from VerdantUI to provision a completely sandboxed
              helper profile and send its join request for human approval.
            </p>
          </div>
          <div className="font-mono text-xs text-[#9CA3AF] tabular-nums">
            {profiles.length} Sandboxed Profile{profiles.length === 1 ? '' : 's'} · Updated{' '}
            {formatTime(snapshot.generatedAt)}
          </div>
        </div>

        <div className="mt-4 rounded-lg border border-[#1F2937] bg-[#111827] p-5">
          <form onSubmit={handleSubmit} className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <label htmlFor="verdant-helper-join-token" className="sr-only">
              VerdantUI Helper Join Link or Token
            </label>
            <input
              id="verdant-helper-join-token"
              name="joinToken"
              type="text"
              value={joinToken}
              onChange={(e) => setJoinToken(e.target.value)}
              disabled={submitting}
              autoComplete="off"
              spellCheck={false}
              placeholder="Paste the helper join link (…#helper-invite=…) or join token from your VerdantUI"
              className="min-w-0 flex-1 rounded-md border border-[#374151] bg-[#0B0F17] px-3.5 py-2.5 font-mono text-xs text-[#F9FAFB] placeholder-[#6B7280] focus:border-[#10B981] focus:outline-none disabled:opacity-60"
            />
            <button
              type="submit"
              disabled={submitting || joinToken.trim().length === 0}
              className="shrink-0 rounded-md border border-[#10B981]/50 bg-[#10B981]/15 px-5 py-2.5 font-display text-xs font-semibold text-[#10B981] transition-colors hover:bg-[#10B981]/25 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {submitting ? 'Provisioning…' : 'Join Helper'}
            </button>
          </form>

          <RouterActivity />

          {submitError && (
            <div
              role="alert"
              className="mt-3 rounded-md border border-[#EF4444]/40 bg-[#0B0F17] px-3.5 py-2 font-mono text-xs text-[#EF4444]"
            >
              {submitError}
            </div>
          )}

          {submitSuccess && (
            <div
              role="status"
              className="mt-3 rounded-md border border-[#10B981]/40 bg-[#0B0F17] px-3.5 py-2 font-mono text-xs text-[#10B981]"
            >
              {submitSuccess}
            </div>
          )}
        </div>
      </section>

      {/* 02. Active Sandboxed Helper Profiles (or Clean Zero-Profile Startup State) */}
      {profiles.length === 0 ? (
        <section
          aria-labelledby="heading-empty-profiles"
          className="rounded-lg border border-[#1F2937] bg-[#111827] p-6"
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2
              id="heading-empty-profiles"
              className="font-display text-base font-semibold text-[#F9FAFB]"
            >
              No Helper Profiles Provisioned Yet
            </h2>
            <span className="font-mono text-xs text-[#9CA3AF] tabular-nums">
              0 Profiles · Fresh Cold Boot
            </span>
          </div>
          <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[#D1D5DB]">
            This runtime starts without a fixed identity. Each helper join token you enter above
            provisions an isolated helper instance with its own P-256 identity key, X25519 HPKE
            encryption key, Ed25519 IPNS mailbox, dedicated IndexedDB database, and Verdant Studio
            context pool.
          </p>

          <div className="mt-5 grid grid-cols-1 divide-y divide-[#1F2937] border-t border-[#1F2937] pt-5 sm:grid-cols-2 sm:divide-y-0 sm:divide-x xl:grid-cols-4">
            <div className="py-3 sm:px-4 sm:py-0 first:sm:pl-0">
              <div className="font-mono text-xs text-[#10B981]">Step 01</div>
              <div className="mt-1 font-display text-sm font-semibold text-[#F9FAFB]">
                Create Invite in VerdantUI
              </div>
              <p className="mt-1 text-xs text-[#9CA3AF]">
                Generate a signed helper join link from Device &amp; Helper Sync in VerdantUI.
              </p>
            </div>
            <div className="py-3 sm:px-4 sm:py-0">
              <div className="font-mono text-xs text-[#10B981]">Step 02</div>
              <div className="mt-1 font-display text-sm font-semibold text-[#F9FAFB]">
                Provision Isolated Sandbox
              </div>
              <p className="mt-1 text-xs text-[#9CA3AF]">
                Paste the link above. Keys are generated locally and a signed join request is
                dispatched to your invite drop mailbox.
              </p>
            </div>
            <div className="py-3 sm:px-4 sm:py-0">
              <div className="font-mono text-xs text-[#10B981]">Step 03</div>
              <div className="mt-1 font-display text-sm font-semibold text-[#F9FAFB]">
                Approve in VerdantUI
              </div>
              <p className="mt-1 text-xs text-[#9CA3AF]">
                Approve the incoming helper request in VerdantUI to publish your owner-signed grant.
              </p>
            </div>
            <div className="py-3 sm:px-4 sm:py-0">
              <div className="font-mono text-xs text-[#10B981]">Step 04</div>
              <div className="mt-1 font-display text-sm font-semibold text-[#F9FAFB]">
                Add to Spaces &amp; Threads
              </div>
              <p className="mt-1 text-xs text-[#9CA3AF]">
                Add the linked helper to any Space or Thread in VerdantUI and watch its replies
                and work here.
              </p>
            </div>
          </div>
        </section>
      ) : (
        <div className="space-y-6">
          {profiles.map((profile) => (
            <SandboxedProfilePanel key={profile.profileId} profile={profile} />
          ))}
        </div>
      )}

      {/* 03. Shared Read-Only Verdant Studio Model Integrity */}
      <section aria-labelledby="heading-model-integrity" className="border-t border-[#1F2937] pt-8">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2
              id="heading-model-integrity"
              className="font-display text-base font-semibold tracking-tight text-[#F9FAFB]"
            >
              Shared Verdant Studio Model &amp; Verification Gates
            </h2>
            <p className="mt-0.5 text-xs text-[#9CA3AF]">
              Read-only declarative weights and the 8-proof ratchet the assistant must pass before it
              acts, shared by every helper sandbox.
            </p>
          </div>
          <div className="font-mono text-xs text-[#9CA3AF] tabular-nums">
            Weights {wf.weightsSha256.slice(0, 12)} · Gen {wf.contextGeneration} · ES256{' '}
            {wf.qualificationState}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-5 xl:grid-cols-2">
          {/* 8-Proof Ratchet Suite */}
          <div className="overflow-x-auto rounded-lg border border-[#1F2937] bg-[#111827]">
            <div className="flex items-baseline justify-between border-b border-[#1F2937] px-4 py-3">
              <h3 className="font-display text-sm font-semibold text-[#F9FAFB]">
                Studio Ratchet Proof Suite
              </h3>
              <span className="font-mono text-xs text-[#10B981] tabular-nums">
                {wf.ratchetPassed}/{wf.ratchetTotal} Passed
              </span>
            </div>
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#1F2937] font-mono text-[11px] text-[#9CA3AF]">
                  <th className="px-4 py-2 font-medium">Proof</th>
                  <th className="px-4 py-2 font-medium">Safety &amp; Quality Invariant</th>
                  <th className="px-4 py-2 text-right font-medium">Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1F2937]">
                {wf.plantedDefects.map((proof) => (
                  <tr key={proof.id}>
                    <td className="px-4 py-2 font-mono text-[11px] text-[#D1D5DB] whitespace-nowrap">
                      {proof.id}
                    </td>
                    <td className="px-4 py-2">
                      <div className="text-[#F9FAFB]">{proof.title}</div>
                      <div className="font-mono text-[10px] text-[#6B7280]">
                        {proof.ruleId} · {proof.observedRefusal}
                      </div>
                    </td>
                    <td
                      className={`px-4 py-2 text-right font-mono text-[11px] font-medium whitespace-nowrap ${
                        proof.caught ? 'text-[#10B981]' : 'text-[#EF4444]'
                      }`}
                    >
                      {proof.caught ? 'PASS' : 'FAIL'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

        </div>
      </section>

    </div>
  );
}
