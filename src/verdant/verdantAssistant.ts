import type {
  DeploymentInfo,
  ThreadEventSummary,
  VerdantTelemetrySummary,
  WakeAdmissionReceipt,
} from '../types/container';
import { artifactInspector } from './artifactInspector';
import { executeComposableHelperPlan } from './helperPlanner';
import { verdantStore } from './verdantStore';
import {
  type IntentDecisionResult,
  type ScopedEvidenceContext,
  type WeightedIntent,
  weightsRewriter,
} from './weightRewriter';

export type AssistantIntent = WeightedIntent;

export interface AssistantWakeInput {
  triggerKind: 'boot-self-check' | 'verdant-notification' | 'push-inbox';
  triggerEvents: ThreadEventSummary[];
  recentEvents: ThreadEventSummary[];
  telemetry: VerdantTelemetrySummary;
  deployment: DeploymentInfo;
}

export interface AssistantWakeOutput {
  intent: AssistantIntent;
  evidenceSources: string[];
  confidence: 'high' | 'medium';
  shouldReply: boolean;
  decisionSummary: string;
  outputText: string;
  latencyMs: number;
  admissionReceipt: WakeAdmissionReceipt;
}

interface ClientSubstrateAudit {
  indexedDbActive: boolean;
  webCryptoActive: boolean;
  peerProfileCount: number;
  cachedIpnsParts: number;
  decodedWitnessCount: number;
}

function auditBrowserSubstrate(
  telemetry: VerdantTelemetrySummary,
  deployment: DeploymentInfo,
): ClientSubstrateAudit {
  return {
    indexedDbActive: verdantStore.isIndexedDbActive(),
    webCryptoActive: deployment.enrollmentState === 'keyless-presence',
    peerProfileCount: Math.max(
      verdantStore.getAllPeersSync().length,
      telemetry.pushBoundPeers.length,
    ),
    cachedIpnsParts: Math.max(verdantStore.getCachedIpnsPartCount(), telemetry.cachedIpnsParts),
    decodedWitnessCount: artifactInspector.getAllWitnesses().length,
  };
}

function mergeKnownEvents(
  recentEvents: ThreadEventSummary[],
  triggerEvents: ThreadEventSummary[],
): ThreadEventSummary[] {
  const byId = new Map<string, ThreadEventSummary>();
  for (const ev of verdantStore.getAllEventsSync()) {
    byId.set(ev.id, ev);
  }
  for (const ev of recentEvents) {
    byId.set(ev.id, ev);
  }
  for (const ev of triggerEvents) {
    byId.set(ev.id, ev);
  }
  return [...byId.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/**
 * Pure Client-Side Composable Verdant Assistant Synthesizer.
 * Delegates every inbound peer request to the arbitrary-duty Helper Planner
 * backed by live event stores, universal gzip/diff/symbol inspection, and
 * ES256 weight-rewriting qualification — zero brittle templates, zero external LLMs.
 */
export function synthesizeGroundedReply(params: {
  intent: WeightedIntent;
  scoped: ScopedEvidenceContext;
  triggerEvents: ThreadEventSummary[];
  recentEvents: ThreadEventSummary[];
  telemetry: VerdantTelemetrySummary;
  deployment: DeploymentInfo;
  audit: ClientSubstrateAudit;
}): { replyText: string; capabilitiesUsed: string[] } {
  const { scoped, triggerEvents, recentEvents, telemetry, deployment } = params;
  const sender = scoped.senderLabel ?? 'team';
  const refTag = scoped.primaryEventId ?? scoped.referencedEventIds[0] ?? 'latest';
  const allEvents = mergeKnownEvents(recentEvents, triggerEvents);

  const plan = executeComposableHelperPlan({
    scoped,
    triggerEvents,
    allEvents,
    telemetry,
    deployment,
    refTag,
    sender,
  });

  return {
    replyText: plan.replyText,
    capabilitiesUsed: plan.capabilitiesUsed,
  };
}

/**
 * Pure Client-Side Verdant Assistant Engine.
 */
export function runVerdantAssistant(input: AssistantWakeInput): AssistantWakeOutput {
  const startedMs = performance.now();
  const { triggerKind, triggerEvents, recentEvents, telemetry, deployment } = input;
  const audit = auditBrowserSubstrate(telemetry, deployment);

  const scoped = weightsRewriter.extractScopedEvidence(triggerEvents, recentEvents);
  const decision: IntentDecisionResult = weightsRewriter.decideIntentAndMove(
    triggerKind,
    triggerEvents,
    scoped,
  );
  const wf = weightsRewriter.getStatus();

  const evidenceSources = ['weights-rewriter', 'browser-ipns-telemetry', 'composable-planner'];
  if (audit.indexedDbActive) evidenceSources.push('indexeddb-store');
  if (audit.webCryptoActive) evidenceSources.push('webcrypto-p256');
  if (audit.decodedWitnessCount > 0) evidenceSources.push('artifact-inspector');
  if (wf.behaviorReceiptVerified) evidenceSources.push('es256-behavior-receipt');
  if (scoped.scopedEvents.length > 0) evidenceSources.push('scoped-thread-history');
  if (scoped.clauses.causalRecords.length > 0) evidenceSources.push('causal-data-index');

  let candidateShouldReply = false;
  let candidateDecisionSummary = '';
  let candidateOutputText = '';

  if (triggerKind === 'boot-self-check') {
    candidateShouldReply = false;
    candidateDecisionSummary = `In-browser Verdant Assistant booted cleanly: gen=${wf.contextGeneration}, ${wf.passedCases}/${wf.totalCases} admission cases verified, qual=${wf.qualificationState}.`;
    candidateOutputText = [
      `Verdant Assistant active in-browser for ${deployment.identityLabel} (${deployment.identityPrismId}): 100% client-side (${deployment.storageBackend}, WebCrypto ${audit.webCryptoActive ? 'P-256 active' : 'ready'}, ${audit.peerProfileCount} IPNS peers, ${audit.decodedWitnessCount} decoded artifacts, head seq=${telemetry.ipnsHeadSeq}).`,
      `Complete Weight-Rewriting Framework: gen=${wf.contextGeneration}, manifest ${wf.manifestSha256.slice(0, 8)}, weights ${wf.weightsSha256.slice(0, 8)}, ${wf.passedCases}/${wf.totalCases} cases verified, ES256 qualification=${wf.qualificationState}.`,
    ].join(' ');
  } else if (triggerKind === 'push-inbox') {
    evidenceSources.push('broadcast-mesh');
    candidateShouldReply = false;
    candidateDecisionSummary =
      'Verdant Assistant audited inbound BroadcastChannel / IPNS delta via weights policy; no unprompted broadcast needed.';
    candidateOutputText = `Audited live browser IPNS delta (${audit.cachedIpnsParts} cached parts, ${audit.decodedWitnessCount} decoded artifacts, head seq=${telemetry.ipnsHeadSeq}).`;
  } else if (!scoped.primaryEventId) {
    candidateShouldReply = false;
    candidateDecisionSummary = 'Empty notification batch; observing silently.';
    candidateOutputText = 'No inbound event payload to evaluate.';
  } else if (decision.move === 'suppress-dedup') {
    evidenceSources.push('scoped-self-dedup');
    candidateShouldReply = false;
    candidateDecisionSummary = `AS-7 replay/dedup guard: already answered ${scoped.senderLabel}'s ${decision.intent} request in ${scoped.threadTitle}; emitting zero duplicate replies.`;
    candidateOutputText = `Observed duplicate/replay ${scoped.primaryEventId} from ${scoped.senderLabel} (${decision.intent}); prior same-thread self-reply already covers this exact subject and witness state.`;
  } else if (decision.move !== 'reply') {
    candidateShouldReply = false;
    candidateDecisionSummary = `Weights classifier scored ${scoped.primaryEventId} from ${scoped.senderLabel} as ${decision.intent} (${Math.round(decision.confidenceScore * 100)}%); designer-helper not directly addressed so observing silently.`;
    candidateOutputText = `Indexed ${triggerEvents.length} event(s) (${scoped.primaryEventId} from ${scoped.senderLabel} on ${scoped.threadTitle}) under ${decision.intent}. Head seq=${telemetry.ipnsHeadSeq}.`;
  } else {
    candidateShouldReply = true;
    const synth = synthesizeGroundedReply({
      intent: decision.intent,
      scoped,
      triggerEvents,
      recentEvents,
      telemetry,
      deployment,
      audit,
    });
    for (const cap of synth.capabilitiesUsed) {
      if (!evidenceSources.includes(`cap:${cap}`)) {
        evidenceSources.push(`cap:${cap}`);
      }
    }
    candidateDecisionSummary = `Composable Verdant Assistant executed [${synth.capabilitiesUsed.join(', ')}] for ${scoped.primaryEventId} from ${scoped.senderLabel} (${decision.intent}, ${Math.round(decision.confidenceScore * 100)}%).`;
    candidateOutputText = synth.replyText;
  }

  const admitted = weightsRewriter.evaluateAndRewriteOutput({
    engine: 'verdant-assistant',
    triggerKind,
    scoped,
    decision,
    candidateShouldReply,
    candidateDecisionSummary,
    candidateOutputText,
    telemetry,
    deployment,
    groundedFallbackBuilder: () =>
      synthesizeGroundedReply({
        intent: decision.intent,
        scoped,
        triggerEvents,
        recentEvents,
        telemetry,
        deployment,
        audit,
      }).replyText,
  });

  const latencyMs = Math.max(1, Math.round(performance.now() - startedMs));

  return {
    intent: decision.intent,
    evidenceSources,
    confidence: decision.confidenceScore >= 0.72 ? 'high' : 'medium',
    shouldReply: admitted.shouldReply,
    decisionSummary: admitted.decisionSummary,
    outputText: admitted.outputText,
    latencyMs,
    admissionReceipt: admitted.receipt,
  };
}
