import type { MultiProfileAppSnapshot } from '../types/container';

interface TopObservabilityBarProps {
  snapshot: MultiProfileAppSnapshot;
}

export function TopObservabilityBar({ snapshot }: TopObservabilityBarProps) {
  const { profiles, weightsFramework: wf, modelDrift } = snapshot;
  const linkedCount = profiles.filter((p) => p.approvalStatus === 'linked').length;
  const pendingCount = profiles.filter((p) => p.approvalStatus === 'pending-approval').length;
  const totalSpaces = profiles.reduce((acc, p) => acc + p.joinedSpaces.length, 0);
  const totalThreads = profiles.reduce((acc, p) => acc + p.joinedThreads.length, 0);
  const ratchetOk = wf.ratchetTotal > 0 && wf.ratchetPassed === wf.ratchetTotal;

  return (
    <header className="border-b border-[#1F2937] bg-[#0B0F17] px-6">
      <div className="mx-auto flex h-14 max-w-[1600px] items-center justify-between gap-6">
        <div className="flex min-w-0 items-baseline gap-3">
          <span className="font-display text-sm font-semibold tracking-tight text-[#F9FAFB] whitespace-nowrap shrink-0">
            Verdant Helper
          </span>
          <span className="hidden truncate text-xs text-[#9CA3AF] sm:inline">
            Sandboxed Multi-Profile Runtime for VerdantUI
          </span>
        </div>

        <div className="hidden min-w-0 items-center gap-3 overflow-hidden font-mono text-xs text-[#9CA3AF] tabular-nums md:flex">
          <span className="whitespace-nowrap text-[#D1D5DB]">
            {profiles.length} Profile{profiles.length === 1 ? '' : 's'}
            {linkedCount > 0 ? ` (${linkedCount} Linked)` : ''}
            {pendingCount > 0 ? ` · ${pendingCount} Pending` : ''}
          </span>
          <span aria-hidden="true" className="text-[#4B5563]">
            ·
          </span>
          <span className="whitespace-nowrap">
            {totalSpaces} Space{totalSpaces === 1 ? '' : 's'} / {totalThreads} Thread
            {totalThreads === 1 ? '' : 's'}
          </span>
          <span aria-hidden="true" className="text-[#4B5563]">
            ·
          </span>
          <span className={ratchetOk ? 'whitespace-nowrap text-[#10B981]' : 'whitespace-nowrap text-[#F59E0B]'}>
            Ratchet {wf.ratchetPassed}/{wf.ratchetTotal}
          </span>
          <span aria-hidden="true" className="text-[#4B5563]">
            ·
          </span>
          <span className="whitespace-nowrap text-[#D1D5DB]">
            Model {modelDrift.overallStatus === 'in-sync' ? 'In Sync' : modelDrift.overallStatus}
          </span>
        </div>
      </div>
    </header>
  );
}
