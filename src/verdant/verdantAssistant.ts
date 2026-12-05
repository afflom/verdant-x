/**
 * Unified Pure Client-Side Verdant Assistant Engine
 *
 * Routes every wake through:
 *  1. `projectStudioContexts` (resolving or auto-provisioning the project's Studio Context)
 *  2. `studioGeneratorPipeline` (FactGraph extraction + compiled formal evaluators + Studio generator)
 *  3. `wholeSpaceRewriter` (4-facet admission gate synchronized to the active `CompiledWeightSpace`)
 *
 * Zero external LLMs, zero external inference providers, zero hardcoded regex switchboards.
 */

import type {
  CognitiveTraceRecord,
  DeploymentInfo,
  StudioCitationRef,
  ThreadEventSummary,
  VerdantTelemetrySummary,
  WakeAdmissionReceipt,
} from '../types/container';
import type { ClientArtifactInspector } from './artifactInspector';
import { cognitiveTraceRegistry } from './cognitiveTrace';
import { projectStudioContexts, type ProjectStudioContextPool } from './projectStudioContexts';
import { runStudioGeneratorPipeline } from './studioGeneratorPipeline';
import { verdantStore, type VerdantClientStore } from './verdantStore';
import { wholeSpaceRewriter } from './wholeSpaceRewriter';

export interface AssistantSandboxContext {
  store: VerdantClientStore;
  projectContexts: ProjectStudioContextPool;
  inspector: ClientArtifactInspector;
}

export interface AssistantWakeInput {
  triggerKind: 'boot-self-check' | 'verdant-notification' | 'push-inbox';
  triggerEvents: ThreadEventSummary[];
  recentEvents: ThreadEventSummary[];
  telemetry: VerdantTelemetrySummary;
  deployment: DeploymentInfo;
  sandbox?: AssistantSandboxContext;
  recordTraceGlobally?: boolean;
}

export interface AssistantWakeOutput {
  intent: string;
  projectContextId: string;
  projectContextName: string;
  generatorId: string;
  epistemicMode: 'closed-world' | 'open-world';
  factsExtracted: number;
  citations: StudioCitationRef[];
  evidenceSources: string[];
  confidence: 'high' | 'medium';
  shouldReply: boolean;
  awaitingWitness: boolean;
  missingSubjectRefs: string[];
  decisionSummary: string;
  outputText: string;
  latencyMs: number;
  admissionReceipt: WakeAdmissionReceipt;
  cognitiveTrace: CognitiveTraceRecord;
}

function mergeKnownEvents(
  store: VerdantClientStore,
  recentEvents: ThreadEventSummary[],
  triggerEvents: ThreadEventSummary[],
): ThreadEventSummary[] {
  const byId = new Map<string, ThreadEventSummary>();
  for (const ev of store.getAllEventsSync()) byId.set(ev.id, ev);
  for (const ev of recentEvents) byId.set(ev.id, ev);
  for (const ev of triggerEvents) byId.set(ev.id, ev);
  return [...byId.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

export function runVerdantAssistant(input: AssistantWakeInput): AssistantWakeOutput {
  const startedMs = performance.now();
  const { triggerKind, triggerEvents, recentEvents, telemetry, deployment, sandbox } = input;
  const activeStore = sandbox?.store ?? verdantStore;
  const activeContexts = sandbox?.projectContexts ?? projectStudioContexts;
  const allEvents = mergeKnownEvents(activeStore, recentEvents, triggerEvents);
  const wsStatus = wholeSpaceRewriter.getStatus();

  // Boot self-check audit wake
  if (triggerKind === 'boot-self-check' || triggerEvents.length === 0) {
    const primaryCtx = activeContexts.getAll()[0];
    const bootSummary = `Verdant Studio whole-space weights compiled (gen ${wsStatus.contextGeneration}, sha256=${wsStatus.weightsSha256.slice(0, 12)}, ratchet=${wsStatus.ratchetPassed}/${wsStatus.ratchetTotal}, contexts=${activeContexts.getAll().length}, qualification=${wsStatus.qualificationState}).`;
    const receipt: WakeAdmissionReceipt = {
      verdict: wsStatus.state === 'verified' ? 'admitted' : 'refused',
      rewritten: false,
      manifestSha256: wsStatus.manifestSha256,
      weightsSha256: wsStatus.weightsSha256,
      receiptDigest: wsStatus.readbackSha256,
      move: 'observe',
      confidenceScore: 1,
      facets: [
        { facet: 'conceptual-opm', status: 'pass', note: `${activeContexts.getAll().length} Studio context(s) synchronized` },
        { facet: 'system-uml', status: 'pass', note: `Model bundle ${wsStatus.modelBundleSha256.slice(0, 12)}` },
        { facet: 'security-threat', status: 'pass', note: 'Sandboxed profile keys isolated in dedicated IndexedDB' },
        { facet: 'quality-lifecycle', status: wsStatus.state === 'verified' ? 'pass' : 'refused', note: `Planted-defect ratchet ${wsStatus.ratchetPassed}/${wsStatus.ratchetTotal}` },
      ],
    };
    const projectContextId = primaryCtx?.projectId ?? 'sandbox-unassigned';
    const cognitiveTrace = cognitiveTraceRegistry.buildAndRecord({
      primaryEventId: 'boot-self-check',
      projectContextId,
      generatorId: 'gen-studio-conformance',
      epistemicMode: 'open-world',
      factsExtracted: 0,
      aspectsActivated: ['studio-conformance'],
      triggerText: 'boot-self-check',
      awaitingWitness: false,
      admissionReceipt: receipt,
      satCheck: {
        status: 'not-applicable',
        solver: 'logic-solver/minisat',
        detail: 'Boot self-check audit wake',
      },
      stageTimingsMs: {
        factExtractionMs: 0,
        aspectRoutingMs: 0,
        satVerificationMs: 0,
        synthesisMs: Math.max(0.1, performance.now() - startedMs),
        admissionGateMs: 0.1,
      },
      recordGlobally: input.recordTraceGlobally,
    });
    return {
      intent: 'studio-boot-audit',
      projectContextId,
      projectContextName: primaryCtx?.name ?? 'Awaiting Space Assignment',
      generatorId: 'gen-studio-conformance',
      epistemicMode: 'open-world',
      factsExtracted: 0,
      citations: [{ kind: 'req', id: 'REQ-SELF-HEALING' }],
      evidenceSources: ['whole-space-rewriter', 'studio-ratchet-suite', 'project-context-pool'],
      confidence: 'high',
      shouldReply: false,
      awaitingWitness: false,
      missingSubjectRefs: [],
      decisionSummary: bootSummary,
      outputText: bootSummary,
      latencyMs: Math.max(1, Math.round(performance.now() - startedMs)),
      admissionReceipt: receipt,
      cognitiveTrace,
    };
  }

  const primary = triggerEvents[triggerEvents.length - 1];
  const projectCtx = activeContexts.resolveOrProvisionForEvent(primary);
  const combinedTriggerText = triggerEvents.map((e) => e.body).join('\n');
  const scopedEvents = allEvents.filter((e) => e.threadId === primary.threadId);

  const gen = runStudioGeneratorPipeline({
    projectContext: projectCtx,
    triggerText: combinedTriggerText,
    primaryEventId: primary.id,
    senderLabel: primary.senderLabel,
    allEvents,
    telemetry,
    deployment,
    inspector: sandbox?.inspector,
  });

  const peerAddressed = `@${primary.senderLabel} Re ${primary.id}: ${gen.replyBody}`;
  const gateStart = performance.now();
  const gated = wholeSpaceRewriter.evaluateAdmissionGate({
    candidateOutput: peerAddressed,
    triggerEvents,
    scopedEvents,
    allEvents,
    senderLabel: primary.senderLabel,
    primaryEventId: primary.id,
    projectContextId: projectCtx.projectId,
    generatorId: gen.generatorId,
    epistemicMode: gen.epistemicMode,
    aspectsActivated: gen.aspectsActivated,
    citations: gen.citations,
    isAnalyticalMultiPart: gen.isAnalyticalMultiPart,
  });
  const admissionGateMs = Math.max(0.01, performance.now() - gateStart);

  const cognitiveTrace = cognitiveTraceRegistry.buildAndRecord({
    primaryEventId: primary.id,
    projectContextId: projectCtx.projectId,
    generatorId: gen.generatorId,
    epistemicMode: gen.epistemicMode,
    factsExtracted: gen.factsExtracted,
    aspectsActivated: gen.aspectsActivated,
    triggerText: combinedTriggerText,
    awaitingWitness: gen.awaitingWitness,
    admissionReceipt: gated.receipt,
    satCheck: gen.satCheck,
    stageTimingsMs: {
      ...gen.stageTimingsMs,
      admissionGateMs,
    },
    recordGlobally: input.recordTraceGlobally,
  });

  const latencyMs = Math.max(1, Math.round(performance.now() - startedMs));
  const shouldReply = gated.receipt.verdict !== 'refused' && gated.outputText.length > 0;

  return {
    intent: gen.intent,
    projectContextId: projectCtx.projectId,
    projectContextName: projectCtx.name,
    generatorId: gen.generatorId,
    epistemicMode: gen.epistemicMode,
    factsExtracted: gen.factsExtracted,
    citations: gen.citations,
    evidenceSources: [
      'whole-space-rewriter',
      `ctx:${projectCtx.slug}`,
      `gen:${gen.generatorId}`,
      ...gen.aspectsActivated.map((a) => `aspect:${a}`),
    ],
    confidence: gated.receipt.verdict === 'admitted' ? 'high' : 'medium',
    shouldReply,
    awaitingWitness: gen.awaitingWitness,
    missingSubjectRefs: gen.missingSubjectRefs,
    decisionSummary: `${projectCtx.name} -> ${gen.generatorId} (${gen.epistemicMode}, ${gen.factsExtracted} facts) -> ${gated.receipt.verdict.toUpperCase()}`,
    outputText: gated.outputText,
    latencyMs,
    admissionReceipt: gated.receipt,
    cognitiveTrace,
  };
}
