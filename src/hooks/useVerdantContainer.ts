import { useCallback, useEffect, useState } from 'react';
import type { MultiProfileAppSnapshot } from '../types/container';
import {
  profileSandboxManager,
  type ProvisionJoinResult,
} from '../verdant/profileManager';

export interface UseVerdantContainerResult {
  snapshot: MultiProfileAppSnapshot;
  provisionFromJoinToken: (rawToken: string) => Promise<ProvisionJoinResult>;
  submitting: boolean;
  submitError: string | null;
  submitSuccess: string | null;
}

/**
 * React hook bound to the completely sandboxed `profileSandboxManager`.
 * Starts with zero profiles on cold boot and only exposes join-token provisioning
 * plus read-only observability snapshots of every isolated helper profile.
 */
export function useVerdantContainer(): UseVerdantContainerResult {
  const [snapshot, setSnapshot] = useState<MultiProfileAppSnapshot>(() =>
    profileSandboxManager.getSnapshot(),
  );
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    const unsubscribe = profileSandboxManager.subscribe((next) => {
      if (!active) return;
      setSnapshot(next);
    });

    void profileSandboxManager.start().catch(() => {
      // Non-fatal boot warning surfaced inside snapshot
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const provisionFromJoinToken = useCallback(async (rawToken: string): Promise<ProvisionJoinResult> => {
    setSubmitting(true);
    setSubmitError(null);
    setSubmitSuccess(null);
    try {
      const res = await profileSandboxManager.provisionFromJoinToken(rawToken);
      if (res.ok) {
        setSubmitSuccess(
          res.profile.approvalStatus === 'pending-approval'
            ? `Provisioned isolated helper "${res.profile.label}" (${res.profile.prismId}) and sent join request ${res.profile.joinRequestId ?? ''} to VerdantUI for human approval.`
            : `Provisioned isolated helper "${res.profile.label}" (${res.profile.prismId}). ${res.profile.approvalNote}`,
        );
      } else {
        setSubmitError(res.error);
      }
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to provision helper profile.';
      setSubmitError(msg);
      return { ok: false, error: msg };
    } finally {
      setSubmitting(false);
    }
  }, []);

  return {
    snapshot,
    provisionFromJoinToken,
    submitting,
    submitError,
    submitSuccess,
  };
}
