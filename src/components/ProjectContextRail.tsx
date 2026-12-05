import type { HelperApprovalStatus, MultiProfileAppSnapshot } from '../types/container';

interface ProjectContextRailProps {
  snapshot: MultiProfileAppSnapshot;
}

function approvalTone(status: HelperApprovalStatus): string {
  if (status === 'linked') return 'text-[#10B981]';
  if (status === 'revoked' || status === 'join-failed') return 'text-[#EF4444]';
  return 'text-[#F59E0B]';
}

function approvalLabel(status: HelperApprovalStatus): string {
  switch (status) {
    case 'linked':
      return 'Linked';
    case 'pending-approval':
      return 'Pending Approval';
    case 'provisioning':
      return 'Provisioning';
    case 'revoked':
      return 'Revoked';
    case 'join-failed':
      return 'Retry Pending';
  }
}

export function ProjectContextRail({ snapshot }: ProjectContextRailProps) {
  const { profiles, weightsFramework: wf, modelDrift } = snapshot;

  return (
    <aside className="w-full shrink-0 border-b border-[#1F2937] bg-[#0B0F17] p-5 lg:w-[292px] lg:border-r lg:border-b-0">
      {/* 1. Provisioned Sandboxed Profiles */}
      <section aria-label="Provisioned helper profiles">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="font-display text-xs font-semibold tracking-wide text-[#9CA3AF]">
            Sandboxed Profiles
          </h2>
          <span className="font-mono text-[11px] text-[#D1D5DB] tabular-nums">
            {profiles.length} active
          </span>
        </div>

        {profiles.length === 0 ? (
          <p className="mt-3 text-xs leading-relaxed text-[#6B7280]">
            No helper profiles exist on startup. Enter a VerdantUI helper join link to provision an
            isolated helper instance with its own keys and IndexedDB sandbox.
          </p>
        ) : (
          <div className="mt-3 divide-y divide-[#1F2937] border-t border-b border-[#1F2937]">
            {profiles.map((prof) => (
              <div key={prof.profileId} className="py-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-xs font-medium text-[#F9FAFB]">{prof.label}</span>
                  <span
                    className={`font-mono text-[11px] font-medium whitespace-nowrap ${approvalTone(prof.approvalStatus)}`}
                  >
                    {approvalLabel(prof.approvalStatus)}
                  </span>
                </div>
                <div className="mt-1 truncate font-mono text-[10px] text-[#9CA3AF]">
                  {prof.prismId}
                </div>
                <div className="mt-1 font-mono text-[10px] text-[#6B7280] tabular-nums">
                  {prof.joinedSpaces.length} Space{prof.joinedSpaces.length === 1 ? '' : 's'} ·{' '}
                  {prof.joinedThreads.length} Thread{prof.joinedThreads.length === 1 ? '' : 's'} ·{' '}
                  {prof.workTracker.completed} done
                </div>
                <div className="mt-0.5 truncate font-mono text-[10px] text-[#4B5563]">
                  DB: {prof.sandboxDbName}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 2. How Helper Linking Works */}
      <section aria-label="Helper onboarding protocol" className="mt-6">
        <h2 className="font-display text-xs font-semibold tracking-wide text-[#9CA3AF]">
          VerdantUI Join Lifecycle
        </h2>
        <ol className="mt-3 space-y-2.5 text-xs leading-relaxed text-[#D1D5DB]">
          <li className="flex items-start gap-2.5">
            <span className="font-mono text-[11px] text-[#6B7280] tabular-nums">01</span>
            <span>Human generates a signed helper join link in VerdantUI.</span>
          </li>
          <li className="flex items-start gap-2.5">
            <span className="font-mono text-[11px] text-[#6B7280] tabular-nums">02</span>
            <span>
              Entering the token provisions a unique sandboxed profile (fresh P-256, HPKE, IPNS
              keys) and sends a join request.
            </span>
          </li>
          <li className="flex items-start gap-2.5">
            <span className="font-mono text-[11px] text-[#6B7280] tabular-nums">03</span>
            <span>Human approves the request in VerdantUI, publishing a signed grant.</span>
          </li>
          <li className="flex items-start gap-2.5">
            <span className="font-mono text-[11px] text-[#6B7280] tabular-nums">04</span>
            <span>
              Human adds the linked helper to Spaces and Threads; it coordinates autonomously.
            </span>
          </li>
        </ol>
      </section>

      {/* 3. Shared Verdant Studio Model Integrity */}
      <section aria-label="Shared Studio model integrity" className="mt-6">
        <h2 className="font-display text-xs font-semibold tracking-wide text-[#9CA3AF]">
          Studio Model Integrity
        </h2>
        <dl className="mt-3 space-y-2 border-t border-[#1F2937] pt-3 font-mono text-[11px] tabular-nums">
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[#6B7280]">Isolation</dt>
            <dd className="text-[#10B981]">Per-Profile Sandbox</dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[#6B7280]">ES256 Qual</dt>
            <dd className={wf.qualificationState === 'matched' ? 'text-[#10B981]' : 'text-[#F59E0B]'}>
              {wf.qualificationState} ({wf.passedCases}/{wf.totalCases})
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[#6B7280]">Ratchet Proofs</dt>
            <dd className="text-[#10B981]">
              {wf.ratchetPassed}/{wf.ratchetTotal} passed
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[#6B7280]">Upstream Sync</dt>
            <dd
              className={
                modelDrift.overallStatus === 'in-sync'
                  ? 'text-[#10B981]'
                  : modelDrift.overallStatus === 'drifted'
                    ? 'text-[#F59E0B]'
                    : 'text-[#9CA3AF]'
              }
            >
              {modelDrift.inSyncCount}/{modelDrift.entries.length} {modelDrift.overallStatus}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <dt className="text-[#6B7280]">Reasoning</dt>
            <dd className="text-[#D1D5DB]">Studio Weights Only</dd>
          </div>
        </dl>
      </section>
    </aside>
  );
}
