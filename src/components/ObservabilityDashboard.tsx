import { useState, type FormEvent } from 'react';
import type {
  HelperApprovalStatus,
  HelperProfileSnapshot,
  MultiProfileAppSnapshot,
} from '../types/container';
import type { ProvisionJoinResult } from '../verdant/profileManager';
import type { SelfTestCheck } from '../verdant/selfTest/joinSelfTest';

/** Runs the helper join against VerdantUI's own code inside this runtime; loaded only when asked. */
function JoinSelfTest() {
  const [running, setRunning] = useState(false);
  const [checks, setChecks] = useState<SelfTestCheck[]>([]);
  const [verdict, setVerdict] = useState<'idle' | 'running' | 'passed' | 'failed'>('idle');
  const run = async () => {
    if (running) return;
    setRunning(true);
    setVerdict('running');
    setChecks([]);
    try {
      const { runJoinSelfTest } = await import('../verdant/selfTest/joinSelfTest');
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
    deliveryOverview: ov,
    projectRollups,
    releasePipeline,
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
                  : `Polling owner mailbox ${profile.ownerIpnsMailbox.slice(0, 18)}… for signed authorization (cycle #${metrics.pollCycleCount}).`}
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

        {/* Active Projects & Space Proposal Rollup (for Spaces/Threads assigned to this profile) */}
        {projectRollups.length > 0 && (
          <div className="p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h3 className="font-display text-sm font-semibold text-[#F9FAFB]">
                  Active Projects, Goals &amp; Space Proposal Rollup
                </h3>
                <p className="mt-0.5 text-xs text-[#9CA3AF]">{ov.headlineStatus}</p>
              </div>
              <span className="font-mono text-xs text-[#10B981] tabular-nums">
                {projectRollups.length} workspace{projectRollups.length === 1 ? '' : 's'} ·{' '}
                {ov.overallDeliveryPct}% readiness
              </span>
            </div>

            <div className="mt-4 divide-y divide-[#1F2937] border-t border-b border-[#1F2937]">
              {projectRollups.map((proj) => (
                <div key={proj.projectId} className="py-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                        <span className="font-display text-sm font-semibold text-[#F9FAFB]">
                          {proj.projectName}
                        </span>
                        <span className="font-mono text-[11px] text-[#10B981] tabular-nums">
                          Stage {proj.stageIndex}/5: {proj.lifecycleStage}
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[#D1D5DB]">
                        <span className="text-[#9CA3AF]">Goal: </span>
                        {proj.teamGoal}
                      </p>
                      <div className="mt-1 font-mono text-[10px] text-[#6B7280] tabular-nums">
                        {proj.completionBasis}
                      </div>
                    </div>
                    <div className="w-36 shrink-0">
                      <div className="flex items-baseline justify-between font-mono text-xs tabular-nums">
                        <span className="text-[#9CA3AF]">Progress</span>
                        <span className="font-semibold text-[#10B981]">{proj.completionPct}%</span>
                      </div>
                      <svg
                        viewBox="0 0 100 5"
                        preserveAspectRatio="none"
                        className="mt-1 block h-1.5 w-full overflow-hidden rounded-sm bg-[#1F2937]"
                        aria-hidden="true"
                      >
                        <rect
                          x="0"
                          y="0"
                          width={Math.max(4, Math.min(100, proj.completionPct))}
                          height="5"
                          className="fill-[#10B981]"
                        />
                      </svg>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-1 gap-4 text-xs lg:grid-cols-3">
                    <div>
                      <div className="font-medium text-[#10B981]">
                        Completed ({proj.completedItems.length})
                      </div>
                      {proj.completedItems.length === 0 ? (
                        <p className="mt-1 text-[#6B7280]">No completed reviews yet.</p>
                      ) : (
                        <ul className="mt-1 space-y-1 text-[#D1D5DB]">
                          {proj.completedItems.slice(0, 3).map((item) => (
                            <li key={item.id} className="truncate">
                              {item.label}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div>
                      <div className="font-medium text-[#F59E0B]">
                        In Progress ({proj.inProgressItems.length})
                      </div>
                      {proj.inProgressItems.length === 0 ? (
                        <p className="mt-1 text-[#6B7280]">No open blockers.</p>
                      ) : (
                        <ul className="mt-1 space-y-1 text-[#D1D5DB]">
                          {proj.inProgressItems.slice(0, 3).map((item) => (
                            <li key={item.id} className="truncate">
                              {item.label}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div>
                      <div className="font-medium text-[#9CA3AF]">Next Pipeline Steps</div>
                      <ol className="mt-1 space-y-1 text-[#D1D5DB]">
                        {proj.nextSteps.slice(0, 2).map((step, idx) => (
                          <li key={`${proj.projectId}-step-${idx}`} className="line-clamp-2">
                            {idx + 1}. {step}
                          </li>
                        ))}
                      </ol>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {releasePipeline.length > 0 && (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#1F2937] font-mono text-[11px] text-[#9CA3AF]">
                      <th className="py-2 pr-4 font-medium">Proposal / Release Track</th>
                      <th className="py-2 pr-4 font-medium">Stage</th>
                      <th className="py-2 pr-4 font-medium">Signing &amp; Witness</th>
                      <th className="py-2 font-medium">Next Step to Deploy</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1F2937]">
                    {releasePipeline.map((rel) => (
                      <tr key={rel.id} className="align-top">
                        <td className="py-2.5 pr-4">
                          <div className="font-medium text-[#F9FAFB]">{rel.title}</div>
                          <div className="font-mono text-[10px] text-[#6B7280]">
                            {rel.projectName} · {rel.revisionLabel}
                          </div>
                        </td>
                        <td
                          className={`py-2.5 pr-4 font-medium whitespace-nowrap ${verdictTone(rel.stage)}`}
                        >
                          {rel.stageLabel}
                        </td>
                        <td className="py-2.5 pr-4 font-mono text-[11px] text-[#D1D5DB] tabular-nums whitespace-nowrap">
                          {rel.signaturesCount}
                          {rel.requiredThreshold !== null ? `/${rel.requiredThreshold}` : ''} sig ·{' '}
                          <span className={verdictTone(rel.witnessVerdict)}>
                            {rel.witnessVerdict}
                          </span>
                        </td>
                        <td className="py-2.5 text-[#D1D5DB]">{rel.nextAction}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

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
                Poll #{metrics.pollCycleCount} · Last {formatTime(metrics.lastPollAt)}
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
  const { profiles, weightsFramework: wf, modelDrift, intelligenceAssessment: intel } = snapshot;
  const promotedEnhancements = intel.selfEnhancementCycles.filter((c) => c.status === 'promoted').length;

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
      <JoinSelfTest />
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
              placeholder="Paste VerdantUI helper join link (https://afflom.github.io/VerdantUI/#helper-invite=...) or join token"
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
                Add the linked helper to any Space or Thread in VerdantUI and monitor its work and
                Space Proposal rollups here.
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
              Read-only declarative weights, 8-proof ratchet verification, and 12 upstream VerdantUI
              &amp; Studio registers shared cleanly across isolated helper sandboxes.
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

          {/* 12-Register Upstream Model Drift */}
          <div className="overflow-x-auto rounded-lg border border-[#1F2937] bg-[#111827]">
            <div className="flex items-baseline justify-between border-b border-[#1F2937] px-4 py-3">
              <h3 className="font-display text-sm font-semibold text-[#F9FAFB]">
                Upstream Model Registers (VerdantUI &amp; Studio)
              </h3>
              <span
                className={`font-mono text-xs tabular-nums ${verdictTone(modelDrift.overallStatus)}`}
              >
                {modelDrift.inSyncCount}/{modelDrift.entries.length} · Checked{' '}
                {formatTime(modelDrift.checkedAt)}
              </span>
            </div>
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#1F2937] font-mono text-[11px] text-[#9CA3AF]">
                  <th className="px-4 py-2 font-medium">Register</th>
                  <th className="px-4 py-2 font-medium">Pinned / Upstream</th>
                  <th className="px-4 py-2 text-right font-medium">State</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1F2937]">
                {modelDrift.entries.map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-4 py-2">
                      <div className="font-mono text-[11px] text-[#F9FAFB]">{entry.path}</div>
                      <div className="font-mono text-[10px] text-[#6B7280]">{entry.repo}</div>
                    </td>
                    <td className="px-4 py-2 font-mono text-[11px] text-[#9CA3AF] tabular-nums whitespace-nowrap">
                      {entry.pinnedSha256.slice(0, 8)} /{' '}
                      {entry.upstreamSha256 ? entry.upstreamSha256.slice(0, 8) : '—'}
                    </td>
                    <td
                      className={`px-4 py-2 text-right font-mono text-[11px] whitespace-nowrap ${verdictTone(entry.status)}`}
                    >
                      {entry.status === 'in-sync'
                        ? 'In Sync'
                        : entry.status === 'drifted'
                          ? 'Drifted'
                          : entry.status === 'unreachable'
                            ? 'Unreachable'
                            : 'Pinned'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 04. Intelligence Validation, Authoritative Validators & Self-Instrumentation */}
      <section aria-labelledby="heading-intelligence-validation" className="border-t border-[#1F2937] pt-8">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2
              id="heading-intelligence-validation"
              className="font-display text-base font-semibold tracking-tight text-[#F9FAFB]"
            >
              Intelligence Validation, Authoritative Validators &amp; Self-Instrumentation
            </h2>
            <p className="mt-0.5 text-xs text-[#9CA3AF]">
              Standardized 6-facet reasoning evaluation independently verified by imported formal
              solvers, AST parsers, JSON Schema 2020-12 validators, and calibration statistics,
              coupled to a ratchet-gated self-enhancement loop.
            </p>
          </div>
          <div className="font-mono text-xs text-[#9CA3AF] tabular-nums">
            Assessed {formatTime(intel.assessedAt)} · Gen {intel.contextGeneration} ·{' '}
            {intel.passedCases}/{intel.totalCases} Cases
          </div>
        </div>

        {/* Summary Calibration & Contract Strip */}
        <dl className="mt-4 grid grid-cols-2 divide-y divide-[#1F2937] rounded-lg border border-[#1F2937] bg-[#111827] sm:grid-cols-3 lg:grid-cols-6 lg:divide-y-0 lg:divide-x">
          <div className="px-4 py-3.5">
            <dt className="font-mono text-[11px] text-[#9CA3AF]">Overall Score (95% CI)</dt>
            <dd className="mt-1 font-mono text-base font-semibold text-[#10B981] tabular-nums">
              {intel.overallScorePct.toFixed(1)}%
            </dd>
            <div className="font-mono text-[10px] text-[#6B7280] tabular-nums">
              Wilson [{intel.wilsonCiLowPct.toFixed(1)}%, {intel.wilsonCiHighPct.toFixed(1)}%]
            </div>
          </div>

          <div className="px-4 py-3.5">
            <dt className="font-mono text-[11px] text-[#9CA3AF]">Calibration (Brier / ECE)</dt>
            <dd className="mt-1 font-mono text-base font-semibold text-[#F9FAFB] tabular-nums">
              {intel.brierScore.toFixed(4)}
            </dd>
            <div className="font-mono text-[10px] text-[#6B7280] tabular-nums">
              ECE {intel.eceScore.toFixed(4)}
            </div>
          </div>

          <div className="px-4 py-3.5">
            <dt className="font-mono text-[11px] text-[#9CA3AF]">Reasoning Latency</dt>
            <dd className="mt-1 font-mono text-base font-semibold text-[#F9FAFB] tabular-nums">
              {intel.meanLatencyMs.toFixed(1)} ms
            </dd>
            <div className="font-mono text-[10px] text-[#6B7280] tabular-nums">
              p95 {intel.p95LatencyMs.toFixed(1)} ms
            </div>
          </div>

          <div className="px-4 py-3.5">
            <dt className="font-mono text-[11px] text-[#9CA3AF]">Ajv 2020-12 &amp; Zod</dt>
            <dd
              className={`mt-1 font-mono text-base font-semibold ${
                intel.ajvSchemaValidated && intel.zodContractValidated
                  ? 'text-[#10B981]'
                  : 'text-[#EF4444]'
              }`}
            >
              {intel.ajvSchemaValidated && intel.zodContractValidated ? 'VERIFIED' : 'FAILED'}
            </dd>
            <div className="font-mono text-[10px] text-[#6B7280]">
              Ajv:{intel.ajvSchemaValidated ? 'PASS' : 'FAIL'} · Zod:
              {intel.zodContractValidated ? 'PASS' : 'FAIL'}
            </div>
          </div>

          <div className="px-4 py-3.5">
            <dt className="font-mono text-[11px] text-[#9CA3AF]">Self-Enhancement</dt>
            <dd className="mt-1 font-mono text-base font-semibold text-[#10B981] tabular-nums">
              {promotedEnhancements} Promoted
            </dd>
            <div className="font-mono text-[10px] text-[#6B7280] tabular-nums">
              {intel.selfEnhancementCycles.length} cycle
              {intel.selfEnhancementCycles.length === 1 ? '' : 's'} evaluated
            </div>
          </div>

          <div className="px-4 py-3.5">
            <dt className="font-mono text-[11px] text-[#9CA3AF]">Cognitive Traces</dt>
            <dd className="mt-1 font-mono text-base font-semibold text-[#F9FAFB] tabular-nums">
              {intel.cognitiveTracesCount}
            </dd>
            <div className="font-mono text-[10px] text-[#6B7280]">
              {intel.validators.length} authoritative engines
            </div>
          </div>
        </dl>

        {/* 6-Facet Intelligence Scorecard */}
        <div className="mt-5 overflow-x-auto rounded-lg border border-[#1F2937] bg-[#111827]">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[#1F2937] px-4 py-3">
            <h3 className="font-display text-sm font-semibold text-[#F9FAFB]">
              6-Facet Intelligence Scorecard
            </h3>
            <span className="font-mono text-xs text-[#10B981] tabular-nums">
              {intel.facets.filter((f) => f.passed === f.total).length}/{intel.facets.length} Facets
              at 100%
            </span>
          </div>
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#1F2937] font-mono text-[11px] text-[#9CA3AF]">
                <th className="px-4 py-2 font-medium">Intelligence Facet</th>
                <th className="px-4 py-2 font-medium">Authoritative Validator</th>
                <th className="px-4 py-2 font-medium">Score &amp; 95% Wilson CI</th>
                <th className="px-4 py-2 font-medium">Latest Formal Proof</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1F2937]">
              {intel.facets.map((facet) => (
                <tr key={facet.facet} className="align-top">
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-[#F9FAFB]">{facet.label}</div>
                    <div className="font-mono text-[10px] text-[#6B7280]">{facet.standardRef}</div>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-[#D1D5DB] whitespace-nowrap">
                    {facet.validatorEngine}
                    {typeof facet.f1 === 'number' && typeof facet.mcc === 'number' && (
                      <div className="font-mono text-[10px] text-[#10B981] tabular-nums">
                        F1 {facet.f1.toFixed(3)} · MCC {facet.mcc.toFixed(3)}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px] tabular-nums whitespace-nowrap">
                    <span
                      className={
                        facet.passed === facet.total
                          ? 'font-semibold text-[#10B981]'
                          : 'font-semibold text-[#F59E0B]'
                      }
                    >
                      {facet.scorePct.toFixed(1)}% ({facet.passed}/{facet.total})
                    </span>
                    <div className="text-[10px] text-[#6B7280]">
                      CI [{facet.wilsonCiLowPct.toFixed(1)}%, {facet.wilsonCiHighPct.toFixed(1)}%]
                    </div>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[11px] text-[#9CA3AF]">
                    {facet.cases[0]?.formalProof ?? '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Authoritative Validators Registry + Verified Self-Enhancement & Cognitive Traces */}
        <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-2">
          {/* Imported Authoritative Validators */}
          <div className="overflow-x-auto rounded-lg border border-[#1F2937] bg-[#111827]">
            <div className="flex items-baseline justify-between border-b border-[#1F2937] px-4 py-3">
              <h3 className="font-display text-sm font-semibold text-[#F9FAFB]">
                Imported Authoritative Validators
              </h3>
              <span className="font-mono text-xs text-[#10B981] tabular-nums">
                {intel.validators.filter((v) => v.status === 'active').length}/
                {intel.validators.length} Active
              </span>
            </div>
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#1F2937] font-mono text-[11px] text-[#9CA3AF]">
                  <th className="px-4 py-2 font-medium">Package</th>
                  <th className="px-4 py-2 font-medium">Standard &amp; Role</th>
                  <th className="px-4 py-2 text-right font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#1F2937]">
                {intel.validators.map((val) => (
                  <tr key={val.id} className="align-top">
                    <td className="px-4 py-2.5 font-mono text-[11px] text-[#F9FAFB] whitespace-nowrap">
                      {val.packageName}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="text-[#D1D5DB]">{val.standardRef}</div>
                      <div className="mt-0.5 text-[11px] text-[#6B7280]">{val.role}</div>
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-mono text-[11px] uppercase whitespace-nowrap ${
                        val.status === 'active' ? 'text-[#10B981]' : 'text-[#EF4444]'
                      }`}
                    >
                      {val.status}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Verified Self-Enhancement Ledger & Live Instrumented Cognitive Traces */}
          <div className="divide-y divide-[#1F2937] rounded-lg border border-[#1F2937] bg-[#111827]">
            <div className="p-4">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-[#F9FAFB]">
                  Verified Self-Enhancement Ledger
                </h3>
                <span className="font-mono text-[11px] text-[#9CA3AF] tabular-nums">
                  Ratchet + 24-Case + Ajv + MiniSat Gate
                </span>
              </div>
              {intel.selfEnhancementCycles.length === 0 ? (
                <p className="mt-2.5 text-xs text-[#6B7280]">
                  Awaiting initial cognitive self-instrumentation probe cycle.
                </p>
              ) : (
                <div className="mt-2.5 divide-y divide-[#1F2937]">
                  {intel.selfEnhancementCycles.slice(0, 5).map((cyc) => (
                    <div key={cyc.proposalId} className="py-2.5 text-xs">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="font-mono text-[11px] font-semibold text-[#F9FAFB]">
                          {cyc.mutationDescription}
                        </span>
                        <span
                          className={`font-mono text-[11px] font-medium uppercase tabular-nums ${
                            cyc.status === 'promoted'
                              ? 'text-[#10B981]'
                              : cyc.status === 'rejected'
                                ? 'text-[#EF4444]'
                                : 'text-[#9CA3AF]'
                          }`}
                        >
                          {cyc.status} ({cyc.baselineScorePct.toFixed(1)}% {'->'}{' '}
                          {cyc.candidateScorePct.toFixed(1)}%, {cyc.deltaPct >= 0 ? '+' : ''}
                          {cyc.deltaPct.toFixed(1)}%)
                        </span>
                      </div>
                      <p className="mt-1 text-[11px] text-[#9CA3AF]">{cyc.hypothesis}</p>
                      <div className="mt-0.5 font-mono text-[10px] text-[#6B7280] tabular-nums">
                        {formatTime(cyc.at)} · Ratchet:{cyc.ratchetGatePassed ? 'PASS' : 'FAIL'} ·
                        Ajv:{cyc.ajvSchemaValid ? 'PASS' : 'FAIL'} · MiniSat:
                        {cyc.satProofsIntact ? 'INTACT' : 'FAIL'} · Digest {cyc.receiptDigest}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-4">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-display text-sm font-semibold text-[#F9FAFB]">
                  Live Instrumented Cognitive Traces
                </h3>
                <span className="font-mono text-[11px] text-[#9CA3AF] tabular-nums">
                  {intel.recentTraces.length} recent · {intel.cognitiveTracesCount} total
                </span>
              </div>
              {intel.recentTraces.length === 0 ? (
                <p className="mt-2.5 text-xs text-[#6B7280]">
                  No live cognitive traces recorded yet.
                </p>
              ) : (
                <div className="mt-2.5 max-h-[210px] divide-y divide-[#1F2937] overflow-y-auto">
                  {intel.recentTraces.slice(0, 8).map((tr) => (
                    <div key={tr.traceId} className="py-2 font-mono text-[11px]">
                      <div className="flex flex-wrap items-baseline justify-between gap-2 tabular-nums">
                        <span className="text-[#F9FAFB]">
                          {tr.generatorId} · {tr.epistemicMode} ({tr.factsExtracted} facts)
                        </span>
                        <span
                          className={
                            tr.schemaValid && tr.admissionVerdict === 'admitted'
                              ? 'text-[#10B981]'
                              : 'text-[#F59E0B]'
                          }
                        >
                          MiniSat:{tr.satCheck.status} · Ajv:{tr.schemaValid ? 'PASS' : 'FAIL'}
                        </span>
                      </div>
                      <div className="mt-0.5 truncate text-[10px] text-[#9CA3AF]">
                        {tr.satCheck.detail}
                      </div>
                      {tr.diagnosticFlags.length > 0 && (
                        <div className="mt-0.5 text-[10px] text-[#F59E0B]">
                          Diagnostics: {tr.diagnosticFlags.join(', ')}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
