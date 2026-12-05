/**
 * Declarative Project-to-Release Delivery Rollup Projection
 *
 * Synthesizes human-meaningful team goals, completion status, completed vs in-progress
 * helper work, next pipeline steps, and Project -> VerdantUI Space Proposal -> Release
 * Gate -> Deployment roll-ups directly from live runtime state and the compiled
 * Verdant Studio / VerdantUI model bundle.
 *
 * Zero hardcoded tasks, zero fabricated metrics, zero mock proposals.
 */

import type {
  DeliveryActivityNote,
  ModelDriftReport,
  PeerSyncSummary,
  ProjectDeliveryRollup,
  ProjectLifecycleStage,
  ProjectStudioContext,
  ReleaseProposalStage,
  ReleaseRollupItem,
  TeamMissionOverview,
  ThreadEventSummary,
  TransportCommSnapshot,
  WakeRecord,
  WeightsFrameworkStatus,
  WitnessSummary,
  WorkItem,
  WorkTrackerSummary,
} from '../types/container';
import { AUTHORITATIVE_STUDIO_MODEL_BUNDLE } from './studioModelBundle';

export interface DeliveryRollupInput {
  helperLabel?: string;
  projectContexts: readonly ProjectStudioContext[];
  workTracker: WorkTrackerSummary;
  verifiedWitnesses: readonly WitnessSummary[];
  wakes: readonly WakeRecord[];
  recentEvents: readonly ThreadEventSummary[];
  peers: readonly PeerSyncSummary[];
  weightsFramework: WeightsFrameworkStatus;
  modelDrift: ModelDriftReport;
  transportComm: TransportCommSnapshot;
}

export interface DeliveryRollupOutput {
  deliveryOverview: TeamMissionOverview;
  projectRollups: ProjectDeliveryRollup[];
  releasePipeline: ReleaseRollupItem[];
}

function summarizeText(raw: string, maxLen = 140): string {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

function humanizeIntent(intent: string | null): string {
  switch (intent) {
    case 'stewardship-audit':
      return 'Stewardship & threshold audit';
    case 'artifact-review':
      return 'Signed artifact & patch review';
    case 'space-proposal':
      return 'VerdantUI Space proposal review';
    case 'studio-conformance':
      return 'Verdant Studio conformance check';
    case 'workload-coordination':
      return 'Team task coordination';
    case 'rollcall-status':
      return 'Team status & readiness check';
    default:
      return 'Helper analysis';
  }
}

function matchesProjectContext(
  ctx: ProjectStudioContext,
  fields: { threadId?: string | null; text?: string | null; projectContextId?: string | null },
  fallbackProjectId: string,
): boolean {
  if (fields.projectContextId) {
    return fields.projectContextId === ctx.projectId;
  }
  if (fields.threadId && ctx.boundThreadIds.includes(fields.threadId)) {
    return true;
  }
  if (fields.text) {
    const lower = fields.text.toLowerCase();
    for (const kw of ctx.boundKeywords) {
      if (kw.length >= 4 && lower.includes(kw)) return true;
    }
  }
  return ctx.projectId === fallbackProjectId;
}

function resolveStewardThresholdForContext(
  ctx: ProjectStudioContext,
  proposalContext?: string,
): number | null {
  const stewards = ctx.foldedStewardship ?? [];
  if (proposalContext) {
    const exact = stewards.find(
      (s) => s.context.toLowerCase() === proposalContext.toLowerCase() && s.threshold !== null,
    );
    if (exact && exact.threshold !== null) return exact.threshold;
  }
  const firstDeclared = stewards.find((s) => s.threshold !== null);
  return firstDeclared?.threshold ?? null;
}

function classifyProposalStage(input: {
  promoted: boolean;
  refinerAgreements: number;
  gateReceiptsCount: number;
  signaturesCount: number;
  requiredThreshold: number | null;
}): { stage: ReleaseProposalStage; stageLabel: string; nextAction: string } {
  if (input.promoted) {
    return {
      stage: 'promoted-deployed',
      stageLabel: 'Promoted & Ready to Deploy',
      nextAction: 'Publish Pages build (build:pages) to afflom.github.io/VerdantUI',
    };
  }
  const thresholdMet =
    input.requiredThreshold !== null
      ? input.signaturesCount >= input.requiredThreshold
      : input.signaturesCount >= 1;
  if (input.signaturesCount > 0 || (input.refinerAgreements > 0 && input.gateReceiptsCount > 0)) {
    if (thresholdMet) {
      return {
        stage: 'steward-signing',
        stageLabel: 'Steward Threshold Met',
        nextAction: 'Record verdant-ui/space-proposal-promotion/1 and run build:pages deployment',
      };
    }
    const needed =
      input.requiredThreshold !== null
        ? `${input.signaturesCount}/${input.requiredThreshold} steward signatures`
        : `${input.signaturesCount} steward signature(s)`;
    return {
      stage: 'steward-signing',
      stageLabel: 'Awaiting Steward Signatures',
      nextAction: `Collect steward signatures (${needed}) before Space promotion`,
    };
  }
  if (input.refinerAgreements > 0 || input.gateReceiptsCount > 0) {
    return {
      stage: 'review-and-gates',
      stageLabel: 'Review & Release Gates',
      nextAction: 'Finish remaining VerdantUI release gates & refiner agreements',
    };
  }
  return {
    stage: 'draft',
    stageLabel: 'Proposal Revision Draft',
    nextAction: 'Run refiner review and attach signed release gate receipts',
  };
}

export function buildDeliveryRollup(input: DeliveryRollupInput): DeliveryRollupOutput {
  const {
    projectContexts,
    workTracker,
    verifiedWitnesses,
    wakes,
    recentEvents,
    peers,
    weightsFramework: wf,
    modelDrift,
    transportComm,
  } = input;

  const uiModel = AUTHORITATIVE_STUDIO_MODEL_BUNDLE.verdantUiModel;
  const requiredGates = [...uiModel.requiredReleaseGates];
  const fallbackProjectId = projectContexts[0]?.projectId ?? 'proj-verdantui';
  const ratchetVerified =
    wf.ratchetTotal > 0 && wf.ratchetPassed === wf.ratchetTotal && wf.qualificationState === 'matched';

  const projectRollups: ProjectDeliveryRollup[] = [];
  const releasePipeline: ReleaseRollupItem[] = [];
  const witnessIdsBoundToProposals = new Set<string>();

  let totalActiveProposals = 0;
  let totalPromotedReleases = 0;

  for (const ctx of projectContexts) {
    const stewards = Array.isArray(ctx.foldedStewardship) ? ctx.foldedStewardship : [];
    const proposals = (Array.isArray(ctx.foldedProposals) ? ctx.foldedProposals : []).filter(
      (p) => !p.withdrawn,
    );
    const routedStandards = Array.isArray(ctx.routedStandards) ? ctx.routedStandards : [];

    // Partition live work items, wakes, witnesses, and team events belonging to this project
    const projectWork: WorkItem[] = workTracker.items.filter((item) =>
      matchesProjectContext(
        ctx,
        { threadId: item.threadId, text: `${item.title} ${item.threadTitle} ${item.subjectRefs.join(' ')}` },
        fallbackProjectId,
      ),
    );

    const projectWakes: WakeRecord[] = wakes.filter(
      (w) =>
        w.triggerKind !== 'boot-self-check' &&
        matchesProjectContext(
          ctx,
          {
            projectContextId: w.projectContextId,
            threadId: w.threadId,
            text: `${w.triggerPreview} ${w.threadName ?? ''}`,
          },
          fallbackProjectId,
        ),
    );

    const projectWitnesses: WitnessSummary[] = verifiedWitnesses.filter((w) =>
      matchesProjectContext(
        ctx,
        { text: `${w.subjectRef} ${w.verdictSummary}` },
        fallbackProjectId,
      ),
    );

    const projectEvents: ThreadEventSummary[] = recentEvents.filter((ev) =>
      matchesProjectContext(
        ctx,
        { threadId: ev.threadId, text: `${ev.threadTitle} ${ev.body}` },
        fallbackProjectId,
      ),
    );

    const completedWork = projectWork.filter((i) => i.status === 'completed');
    const awaitingWitnessWork = projectWork.filter((i) => i.status === 'awaiting-witness');
    const activeWork = projectWork.filter(
      (i) => i.status === 'in-progress' || i.status === 'queued',
    );
    const passingWitnesses = projectWitnesses.filter((w) => w.verdict === 'PASS');
    const publishedWakes = projectWakes.filter((w) => w.publishStatus === 'committed');
    const promotedProposals = proposals.filter((p) => p.promoted);

    totalActiveProposals += proposals.length;
    totalPromotedReleases += promotedProposals.length;

    // Active collaborating team peers observed on this project's threads/wakes/stewardship
    const collaboratorSet = new Set<string>();
    for (const ev of projectEvents) {
      if (!ev.isSelf && ev.senderLabel) collaboratorSet.add(ev.senderLabel);
    }
    for (const w of projectWakes) {
      if (w.senderPeer) collaboratorSet.add(w.senderPeer);
    }
    for (const item of projectWork) {
      if (item.assignedBy) collaboratorSet.add(item.assignedBy);
    }
    for (const st of stewards) {
      for (const signer of st.activeSigners) collaboratorSet.add(signer);
    }
    const activeCollaborators = [...collaboratorSet].slice(0, 6);

    // Build human-readable Completed Work list
    const completedItems: DeliveryActivityNote[] = [];
    for (const item of completedWork.slice(0, 4)) {
      completedItems.push({
        id: `work-done-${item.id}`,
        label: summarizeText(item.title, 88),
        detail: item.outcomeSummary
          ? summarizeText(item.outcomeSummary, 115)
          : `Completed for ${item.assignedBy}${item.witnessSha256 ? ` · witness ${item.witnessSha256.slice(0, 8)}` : ''}`,
        actor: item.assignedBy,
        at: item.completedAt ?? item.updatedAt,
        statusTone: 'positive',
      });
    }
    for (const w of passingWitnesses.slice(0, 3)) {
      completedItems.push({
        id: `wit-done-${w.witnessId}`,
        label: `Verified signed witness ${w.subjectRef} (${w.fileCount} file${w.fileCount === 1 ? '' : 's'})`,
        detail: summarizeText(w.verdictSummary, 115),
        actor: w.senderLabel,
        at: w.at,
        statusTone: 'positive',
      });
    }
    if (completedItems.length < 3) {
      for (const wake of publishedWakes.slice(0, 3 - completedItems.length)) {
        completedItems.push({
          id: `wake-done-${wake.wakeId}`,
          label: `${humanizeIntent(wake.assistantIntent)} for ${wake.senderPeer ?? 'team'}`,
          detail: summarizeText(wake.outputText || wake.decisionSummary, 115),
          actor: wake.senderPeer ?? 'team',
          at: wake.completedAt,
          statusTone: 'positive',
        });
      }
    }

    // Build human-readable In-Progress / Awaiting Witness list
    const inProgressItems: DeliveryActivityNote[] = [];
    for (const item of awaitingWitnessWork.slice(0, 4)) {
      const refs = item.subjectRefs.length > 0 ? item.subjectRefs.join(', ') : 'source packet';
      inProgressItems.push({
        id: `work-wait-${item.id}`,
        label: summarizeText(item.title, 88),
        detail: `Awaiting signed source witness (${refs}) from ${item.assignedBy} before signing off`,
        actor: item.assignedBy,
        at: item.updatedAt,
        statusTone: 'attention',
      });
    }
    for (const item of activeWork.slice(0, 3)) {
      inProgressItems.push({
        id: `work-act-${item.id}`,
        label: summarizeText(item.title, 88),
        detail: `Active helper task assigned by ${item.assignedBy}`,
        actor: item.assignedBy,
        at: item.updatedAt,
        statusTone: 'neutral',
      });
    }
    for (const pr of proposals.filter((p) => !p.promoted).slice(0, 3)) {
      const reqThreshold = resolveStewardThresholdForContext(ctx, pr.context);
      inProgressItems.push({
        id: `prop-act-${pr.proposalId}`,
        label: `Space Proposal ${pr.title || pr.proposalId} (rev ${pr.latestRevision})`,
        detail: `${pr.refinerAgreements} refiner agreement(s) · ${pr.gateReceipts.length} gate receipt(s) · ${pr.stewardSignatures.length}${reqThreshold ? `/${reqThreshold}` : ''} steward signature(s)`,
        actor: pr.context,
        at: ctx.streamMetrics.lastStreamAt,
        statusTone: pr.stewardSignatures.length > 0 ? 'positive' : 'neutral',
      });
    }

    // Build deterministic Next Pipeline Steps based strictly on unmet state
    const nextSteps: string[] = [];
    if (awaitingWitnessWork.length > 0) {
      const firstWaiting = awaitingWitnessWork[0];
      const refs =
        firstWaiting.subjectRefs.length > 0 ? firstWaiting.subjectRefs.join(', ') : firstWaiting.sourceEventId;
      nextSteps.push(
        `Verify signed source witness for ${refs} upon arrival to automatically complete ${firstWaiting.assignedBy}'s review.`,
      );
    }
    if (activeWork.length > 0) {
      nextSteps.push(
        `Complete ${activeWork.length} active team task(s) and publish signed replies to bound Verdant threads.`,
      );
    }
    if (proposals.length > 0) {
      for (const pr of proposals.slice(0, 2)) {
        const reqThreshold = resolveStewardThresholdForContext(ctx, pr.context);
        const cls = classifyProposalStage({
          promoted: pr.promoted,
          refinerAgreements: pr.refinerAgreements,
          gateReceiptsCount: pr.gateReceipts.length,
          signaturesCount: pr.stewardSignatures.length,
          requiredThreshold: reqThreshold,
        });
        nextSteps.push(`${pr.title || pr.proposalId}: ${cls.nextAction}.`);
      }
    } else if (passingWitnesses.length > 0) {
      nextSteps.push(
        `Roll ${passingWitnesses.length} verified PASS witness(es) into a VerdantUI Space Proposal (verdant-ui/space-proposal/1) with release gate receipts.`,
      );
    } else {
      nextSteps.push(
        `Monitor bound team streams for patch bundles, governance checks, or new Space proposals (${routedStandards.length} Studio standards armed).`,
      );
    }
    if (modelDrift.driftedCount > 0) {
      nextSteps.push(
        `Reconcile ${modelDrift.driftedCount} drifted upstream register(s) against pinned Studio/VerdantUI baseline.`,
      );
    }
    if (promotedProposals.length === 0) {
      nextSteps.push(
        `Clear ${requiredGates.length} VerdantUI release gates & steward threshold to promote and deploy to Pages.`,
      );
    }

    // Transparent, deterministic 4-milestone completion calculation (25 pts each)
    const modelScore =
      routedStandards.length > 0
        ? ratchetVerified
          ? 25
          : Math.round(25 * (wf.ratchetPassed / Math.max(1, wf.ratchetTotal)))
        : 0;

    let workScore = 0;
    if (projectWork.length > 0) {
      workScore = Math.round(25 * (completedWork.length / projectWork.length));
    } else if (publishedWakes.length > 0) {
      workScore = 25;
    } else if (projectWakes.length > 0 || ctx.streamMetrics.admittedOutputs > 0) {
      workScore = 15;
    }

    let verificationScore = 0;
    if (passingWitnesses.length > 0) verificationScore += 15;
    else if (projectWitnesses.length > 0) verificationScore += 7;
    if (stewards.length > 0 && stewards.every((s) => s.conflicts.length === 0)) {
      verificationScore += 10;
    } else if (stewards.length > 0) {
      verificationScore += 5;
    }

    let releaseScore = 0;
    if (promotedProposals.length > 0) {
      releaseScore = 25;
    } else if (proposals.length > 0) {
      const topProp = proposals[0];
      const reqT = resolveStewardThresholdForContext(ctx, topProp.context);
      releaseScore = 8;
      if (topProp.refinerAgreements > 0 || topProp.gateReceipts.length > 0) releaseScore += 7;
      if (
        topProp.stewardSignatures.length > 0 &&
        (reqT === null || topProp.stewardSignatures.length >= reqT)
      ) {
        releaseScore += 5;
      }
    } else if (passingWitnesses.length > 0) {
      releaseScore = 8;
    }

    const completionPct = Math.min(100, modelScore + workScore + verificationScore + releaseScore);

    // Derive lifecycle stage cleanly from actual milestone progress
    let lifecycleStage: ProjectLifecycleStage = 'Context Sync & Monitoring';
    let stageIndex: 1 | 2 | 3 | 4 | 5 = 1;
    if (promotedProposals.length > 0) {
      lifecycleStage = 'Promoted & Ready to Deploy';
      stageIndex = 5;
    } else if (proposals.some((p) => p.stewardSignatures.length > 0)) {
      lifecycleStage = 'Steward Signing & Readiness';
      stageIndex = 4;
    } else if (proposals.length > 0 || passingWitnesses.length > 0) {
      lifecycleStage = 'Proposal Qualification & Gates';
      stageIndex = 3;
    } else if (
      projectWork.length > 0 ||
      projectWakes.length > 0 ||
      ctx.streamMetrics.inboundEvents > 0
    ) {
      lifecycleStage = 'Active Review & Analysis';
      stageIndex = 2;
    }

    // Build honest, plain-language completion basis explaining the exact percentage
    const basisParts: string[] = [];
    basisParts.push(`${routedStandards.length} standards & ${wf.ratchetPassed}/${wf.ratchetTotal} ratchet`);
    if (projectWork.length > 0) {
      basisParts.push(`${completedWork.length}/${projectWork.length} tasks done`);
    } else if (publishedWakes.length > 0) {
      basisParts.push(`${publishedWakes.length} published reply`);
    } else {
      basisParts.push('awaiting scoped tasks');
    }
    if (projectWitnesses.length > 0) {
      basisParts.push(`${passingWitnesses.length}/${projectWitnesses.length} witnesses PASS`);
    }
    if (proposals.length > 0) {
      basisParts.push(`${promotedProposals.length}/${proposals.length} proposals promoted`);
    } else {
      basisParts.push('no Space proposal opened yet');
    }

    const stewardshipSummary =
      stewards.length > 0
        ? stewards
            .slice(0, 2)
            .map(
              (st) =>
                `${st.context}: ${st.activeSigners.length} signer(s), threshold ${st.threshold ?? 'undeclared'}`,
            )
            .join(' · ')
        : 'No stewardship threshold events folded on this project stream yet';

    const lastActivityAt =
      ctx.streamMetrics.lastStreamAt ??
      projectWakes[0]?.completedAt ??
      projectWork[0]?.updatedAt ??
      ctx.updatedAt;

    projectRollups.push({
      projectId: ctx.projectId,
      projectName: ctx.name,
      slug: ctx.slug,
      originLabel:
        ctx.origin === 'seeded'
          ? 'Core Verdant Workspace'
          : ctx.origin === 'discovered'
            ? 'Auto-Discovered Team Project'
            : 'Workspace Project',
      teamGoal: ctx.purpose,
      lifecycleStage,
      stageIndex,
      completionPct,
      completionBasis: basisParts.join(' · '),
      completedItems: completedItems.slice(0, 4),
      inProgressItems: inProgressItems.slice(0, 4),
      nextSteps: nextSteps.slice(0, 3),
      linkedProposalsCount: proposals.length,
      promotedProposalsCount: promotedProposals.length,
      verifiedWitnessCount: projectWitnesses.length,
      passingWitnessCount: passingWitnesses.length,
      routedStandardsCount: routedStandards.length,
      activeCollaborators,
      stewardshipSummary,
      lastActivityAt,
    });

    // Populate Release & Space Proposal Rollup Pipeline
    for (const pr of proposals) {
      const reqThreshold = resolveStewardThresholdForContext(ctx, pr.context);
      const cls = classifyProposalStage({
        promoted: pr.promoted,
        refinerAgreements: pr.refinerAgreements,
        gateReceiptsCount: pr.gateReceipts.length,
        signaturesCount: pr.stewardSignatures.length,
        requiredThreshold: reqThreshold,
      });
      const matchedWitness = projectWitnesses.find(
        (w) =>
          (pr.latestDigest && w.computedSha256.startsWith(pr.latestDigest.slice(0, 8))) ||
          w.subjectRef.toLowerCase().includes(pr.proposalId.toLowerCase()),
      );
      if (matchedWitness) witnessIdsBoundToProposals.add(matchedWitness.witnessId);

      releasePipeline.push({
        id: `prop-${ctx.projectId}-${pr.proposalId}`,
        title: pr.title || pr.proposalId,
        projectId: ctx.projectId,
        projectName: ctx.name,
        kind: 'space-proposal',
        stage: cls.stage,
        stageLabel: cls.stageLabel,
        revisionLabel: `rev ${pr.latestRevision}${pr.latestDigest ? ` · ${pr.latestDigest.slice(0, 8)}` : ''}`,
        agreementsCount: pr.refinerAgreements,
        signaturesCount: pr.stewardSignatures.length,
        requiredThreshold: reqThreshold,
        witnessVerdict: matchedWitness ? matchedWitness.verdict : 'PENDING',
        gateReadinessLabel: `${pr.gateReceipts.length}/${requiredGates.length} receipts · ratchet ${wf.ratchetPassed}/${wf.ratchetTotal}`,
        nextAction: cls.nextAction,
        lastEventId: pr.lastEventId,
      });
    }

    // Add unbound verified release-candidate witnesses
    for (const w of projectWitnesses) {
      if (witnessIdsBoundToProposals.has(w.witnessId)) continue;
      releasePipeline.push({
        id: `rc-${ctx.projectId}-${w.witnessId}`,
        title: `Release Candidate ${w.subjectRef}`,
        projectId: ctx.projectId,
        projectName: ctx.name,
        kind: 'release-candidate',
        stage: w.verdict === 'PASS' ? 'review-and-gates' : 'draft',
        stageLabel: w.verdict === 'PASS' ? 'Witness Verified (PASS)' : `Witness ${w.verdict}`,
        revisionLabel: `${w.fileCount} file(s) · sha ${w.computedSha256.slice(0, 8)}`,
        agreementsCount: w.verdict === 'PASS' ? 1 : 0,
        signaturesCount: 0,
        requiredThreshold: resolveStewardThresholdForContext(ctx),
        witnessVerdict: w.verdict,
        gateReadinessLabel: `ratchet ${wf.ratchetPassed}/${wf.ratchetTotal} · ${requiredGates.length} release gates`,
        nextAction:
          w.verdict === 'PASS'
            ? 'Open VerdantUI Space Proposal with gate receipts for steward signing'
            : 'Resolve witness review findings and resubmit signed patch bundle',
        lastEventId: w.witnessId,
      });
    }

    // If project has neither folded proposals nor release witnesses yet, show its live Release Track truthfully
    if (proposals.length === 0 && projectWitnesses.length === 0) {
      releasePipeline.push({
        id: `track-${ctx.projectId}`,
        title: `${ctx.name} Space Release Track`,
        projectId: ctx.projectId,
        projectName: ctx.name,
        kind: 'project-release-track',
        stage: 'draft',
        stageLabel:
          awaitingWitnessWork.length > 0
            ? 'Awaiting Signed Witness'
            : projectWork.length > 0 || projectWakes.length > 0
              ? 'Gathering Review Evidence'
              : 'Standing By for Proposal',
        revisionLabel: `LOD ${ctx.lodRank} · ${routedStandards.length} standards`,
        agreementsCount: 0,
        signaturesCount: 0,
        requiredThreshold: resolveStewardThresholdForContext(ctx),
        witnessVerdict: 'PENDING',
        gateReadinessLabel: `local ratchet ${wf.ratchetPassed}/${wf.ratchetTotal} · ${requiredGates.length} Pages gates`,
        nextAction:
          awaitingWitnessWork.length > 0
            ? `Verify signed witness for ${awaitingWitnessWork[0].subjectRefs.join(', ') || awaitingWitnessWork[0].sourceEventId} before opening Space proposal`
            : 'Await team patch bundle or verdant-ui/space-proposal/1 on bound streams',
        lastEventId: null,
      });
    }
  }

  const syncedPeers = peers.filter((p) => p.active);
  const activeTeamPeers = (syncedPeers.length > 0 ? syncedPeers : peers)
    .map((p) => p.label)
    .slice(0, 8);

  const overallDeliveryPct =
    projectRollups.length > 0
      ? Math.round(
          projectRollups.reduce((acc, p) => acc + p.completionPct, 0) / projectRollups.length,
        )
      : 0;

  // Build one concise, honest plain-English headline summarizing what the helper is doing right now
  const activeHelperLabel = input.helperLabel?.trim() || 'verdant-helper';
  let headlineStatus: string;
  if (projectRollups.length === 0) {
    headlineStatus =
      peers.length > 0
        ? `Linked as ${activeHelperLabel} (${wf.ratchetPassed}/${wf.ratchetTotal} Studio ratchet proofs verified). Add this helper to a Space or Thread in VerdantUI to spin up its isolated project Studio context.`
        : `Provisioned sandbox for ${activeHelperLabel}. Complete approval in VerdantUI and add this helper to Spaces or Threads to begin coordinating.`;
  } else if (workTracker.awaitingWitness > 0) {
    headlineStatus = `Tracking ${projectRollups.length} active project(s) with ${workTracker.completed} task(s) completed and ${workTracker.awaitingWitness} awaiting signed source witnesses before release sign-off.`;
  } else if (totalActiveProposals > 0) {
    headlineStatus = `Auditing ${totalActiveProposals} active VerdantUI Space proposal(s) across ${projectRollups.length} project(s) (${totalPromotedReleases} promoted for Pages deployment) while synced with ${syncedPeers.length}/${peers.length} team peers.`;
  } else if (workTracker.completed > 0 || transportComm.publishedCount > 0) {
    headlineStatus = `Completed ${workTracker.completed} team commitment(s) and published ${transportComm.publishedCount} signed reply(s) across ${projectRollups.length} active project(s); monitoring ${syncedPeers.length}/${peers.length} peers for the next Space proposal or patch review.`;
  } else {
    headlineStatus = `Synced with ${syncedPeers.length}/${peers.length} Verdant team peers across ${projectRollups.length} active project workspaces (${wf.ratchetPassed}/${wf.ratchetTotal} Studio ratchet proofs verified); listening for team reviews, governance audits, and Space proposals.`;
  }

  const deliveryOverview: TeamMissionOverview = {
    helperLabel: activeHelperLabel,
    helperRoleSummary:
      'Autonomous Verdant team helper participating over E2EE IPNS to review signed patches, verify contextual stewardship thresholds, enforce Verdant Studio standards, and qualify VerdantUI Space Proposals for release deployment.',
    headlineStatus,
    canDo: [...uiModel.helperRoleBoundaries.canDo],
    cannotDo: [...uiModel.helperRoleBoundaries.cannotDo],
    requiredReleaseGates: requiredGates,
    deploymentTarget: 'afflom.github.io/VerdantUI (Space Proposal Promotion -> Pages)',
    activeTeamPeers,
    syncedPeersCount: syncedPeers.length,
    totalPeersCount: peers.length,
    totalProjects: projectRollups.length,
    totalCompletedWork: workTracker.completed,
    totalInProgressWork: workTracker.active,
    totalAwaitingWitness: workTracker.awaitingWitness,
    activeProposalsCount: totalActiveProposals,
    promotedReleasesCount: totalPromotedReleases,
    overallDeliveryPct,
  };

  return {
    deliveryOverview,
    projectRollups,
    releasePipeline,
  };
}
