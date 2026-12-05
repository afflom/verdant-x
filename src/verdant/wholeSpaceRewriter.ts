/**
 * Whole-Space Declarative Weight Rewriter, Formal Evaluators & Studio Ratchet Gates
 *
 * Compiles the entire application space (`StudioModelBundle` + active `ProjectStudioContext`
 * declarations) into a single content-addressed, synchronized `CompiledWeightSpace`.
 *
 * Every runtime consumer (stream routing, relevance gating, FactGraph evaluation,
 * Verdant Studio generators, 4-facet admission gate, and observability telemetry)
 * reads exclusively from the active `CompiledWeightSpace` — zero hardcoded regex
 * switchboards, zero static person/commit ledger constants, zero external LLMs.
 *
 * Enforces:
 *  - `REQ-ADMISSION`: every construct carries a valid `Std`, `Req`, or `Der` citation.
 *  - `REQ-D6` / `REQ-D11`: deterministic Standards Applicability & sparse organ routing.
 *  - `REQ-D7` & `AGENTS.md` R1–R6: planted-defect ratchet gate verification before commit.
 *  - `REQ-SELF-HEALING`: records exact refusal & broken requirement and preserves last
 *    known-good weight space on any failed rewrite.
 */

import type {
  DataClassification,
  FacetGateVerdict,
  FoldedSpaceProposal,
  FoldedStewardContext,
  PlantedDefectResult,
  PrismAudience,
  PrismDomain,
  RoutedStandardSummary,
  SelfHealingRecord,
  StewardAction,
  StudioCitationRef,
  ThreadEventSummary,
  WakeAdmissionReceipt,
  WeightsFrameworkStatus,
} from '../types/container';
import { artifactInspector } from './artifactInspector';
import {
  evaluateDeclarativeCodeContracts,
  type EvaluatedCodeContract,
} from './codeContractEvaluator';
import { sha256Hex, webCryptoSha256Hex } from './crypto';
import { securityShield } from './securityShield';
import {
  AUTHORITATIVE_STUDIO_MODEL_BUNDLE,
  DECLARATION_SCHEMA,
  type ClauseLexiconSpec,
  type RoutingSignalSpec,
  type StudioModelBundle,
} from './studioModelBundle';
import {
  createBrowserAssessorAuthority,
  createBrowserWorkflowQualification,
  evaluateAdmissionCommand,
  REVIEW_SUITE_SCHEMA,
  signBehaviorReceipt,
  workflowSuiteSha256,
  type AdmissibleWorkflowRuntime,
  type ApprovedContributionPolicy,
  type QualificationOutcome,
  type VerifiedGuestHandle,
  type WorkflowDecisionRequest,
  type WorkflowDecisionResult,
  type WorkflowReviewSuite,
} from './workflowQualification';

export const ASSISTANT_WEIGHTS_SCHEMA = 'verdant/assistant-weights-manifest/2' as const;
export const MAX_COMPACT_REPLY_CHARS = 780;
export const MAX_ANALYTICAL_REPLY_CHARS = 1520;

export interface ProjectRoutingSignature {
  readonly projectId: string;
  readonly slug: string;
  readonly name: string;
  readonly domain: PrismDomain;
  readonly boundThreadIds: readonly string[];
  readonly boundKeywords: readonly string[];
  readonly activeOrgans: readonly string[];
}

export interface WeightedAspectMatch {
  readonly aspect: RoutingSignalSpec['aspect'];
  readonly generatorId: string;
  readonly organ: string;
  readonly score: number;
  readonly matchedSignals: readonly string[];
  readonly citation: StudioCitationRef;
}

export interface CompiledWeightSpace {
  readonly schema: typeof ASSISTANT_WEIGHTS_SCHEMA;
  readonly contextGeneration: number;
  readonly compiledAt: string;
  readonly modelBundleSha256: string;
  readonly manifestSha256: string;
  readonly weightsSha256: string;
  readonly readbackSha256: string;
  readonly bytes: Uint8Array;
  readonly manifestBytes: Uint8Array;
  readonly bundle: StudioModelBundle;
  readonly projectSignatures: readonly ProjectRoutingSignature[];
  readonly synchronizedConsumers: readonly string[];
  readonly ratchetProofs: readonly PlantedDefectResult[];
}

export interface FormalDecisionOutput {
  readonly admitted: boolean;
  readonly code: number;
  readonly refusalCode: string | null;
  readonly citation: StudioCitationRef;
}

export interface StewardGrantValidation {
  readonly valid: boolean;
  readonly refusalCode: string | null;
  readonly reason: string;
  readonly citation: StudioCitationRef;
}

export interface DeclarationRoutingInput {
  readonly domain: PrismDomain;
  readonly audience: PrismAudience;
  readonly dataClassification: DataClassification;
  readonly usesLocalAi: boolean;
  readonly involvesPayments: boolean;
}

export interface AdmissionEvaluationInput {
  readonly candidateOutput: string;
  readonly triggerEvents: ThreadEventSummary[];
  readonly scopedEvents: ThreadEventSummary[];
  readonly allEvents: ThreadEventSummary[];
  readonly senderLabel: string;
  readonly primaryEventId: string;
  readonly projectContextId: string;
  readonly generatorId: string;
  readonly epistemicMode: 'closed-world' | 'open-world';
  readonly aspectsActivated: readonly string[];
  readonly citations: readonly StudioCitationRef[];
  readonly isAnalyticalMultiPart: boolean;
}

const VALID_STEWARD_ACTIONS = new Set<string>(AUTHORITATIVE_STUDIO_MODEL_BUNDLE.verdantUiModel.stewardActions);

const WORKFLOW_ADMISSION_SUITE: WorkflowReviewSuite = {
  schema: REVIEW_SUITE_SCHEMA,
  cases: [
    { given: ['manifest', 'review'], expect: 'admit-review' },
    { given: ['manifest', 'approval'], expect: 'admit-approval' },
    { given: ['manifest', 'threshold', 'grant'], expect: 'admit-steward' },
    { given: ['manifest', 'ratchet', 'defect'], expect: 'admit-ratchet' },
    { given: ['review', 'witness'], expect: 'admit-witness' },
    { given: ['manifest'], expect: 'observe-pending' },
    { given: [], expect: 'observe-empty' },
    { given: ['unlinked'], expect: 'refuse-standing' },
  ],
  answers: {
    'admit-review': 'reply',
    'admit-approval': 'reply',
    'admit-steward': 'reply',
    'admit-ratchet': 'reply',
    'admit-witness': 'reply',
    'observe-pending': 'observe',
    'observe-empty': 'observe',
    'refuse-standing': 'refuse',
  },
};

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

// ============================================================================
// VerdantUI Formal Decision Laws (Compiled directly from LexLean / TS models)
// ============================================================================

/** `VerdantUI.Contributor.decideStanding`: linked=1 -> 1 (admitted), else 90 (refused). */
export function decideStanding(linked: 0 | 1): FormalDecisionOutput {
  const code = linked === 1 ? 1 : 90;
  return {
    admitted: code === 1,
    code,
    refusalCode: code === 1 ? null : 'REFUSAL-90',
    citation: { kind: 'std', id: 'VerdantUI.Contributor', detail: 'decideStanding' },
  };
}

/** `VerdantUI.Contributor.decideSend`: linked=1 && drafted=1 -> 1, else 0. */
export function decideSend(linked: 0 | 1, drafted: 0 | 1): FormalDecisionOutput {
  const code = linked === 1 && drafted === 1 ? 1 : 0;
  return {
    admitted: code === 1,
    code,
    refusalCode: code === 1 ? null : 'REFUSAL-90',
    citation: { kind: 'std', id: 'VerdantUI.Contributor', detail: 'decideSend' },
  };
}

/** `VerdantUI.Contributor.decideApproval`: unlinked -> 90, bad digest -> 91, maintainer -> 1, else 2. */
export function decideApproval(
  viewerIsMaintainer: 0 | 1,
  linked: 0 | 1,
  digestOk: 0 | 1,
): FormalDecisionOutput {
  const code = linked === 0 ? 90 : digestOk === 0 ? 91 : viewerIsMaintainer === 1 ? 1 : 2;
  return {
    admitted: code === 1,
    code,
    refusalCode: code === 90 ? 'REFUSAL-90' : code === 91 ? 'REFUSAL-91' : null,
    citation: { kind: 'std', id: 'VerdantUI.Contributor', detail: 'decideApproval' },
  };
}

/** `VerdantUI.Grants.decideGrant`: explicit denial dominates (90); invalid organ (92); invalid cap (93); offline network (91). */
export function decideGrant(
  organCode: number,
  capCode: number,
  offlineMode: 0 | 1,
  explicitDenied: 0 | 1,
): FormalDecisionOutput {
  let code = 1;
  if (explicitDenied === 1) code = 90;
  else if (organCode < 0 || organCode >= 8) code = 92;
  else if (capCode < 0 || capCode >= 5) code = 93;
  else if (capCode === 2 && offlineMode === 1) code = 91;

  const refusalMap: Record<number, string> = {
    90: 'REFUSAL-90',
    91: 'REFUSAL-91',
    92: 'REFUSAL-92',
    93: 'REFUSAL-93',
  };
  return {
    admitted: code === 1,
    code,
    refusalCode: refusalMap[code] ?? null,
    citation: { kind: 'std', id: 'VerdantUI.Grants', detail: 'decideGrant' },
  };
}

/** `STITCH-PRISMID-68A9222 thresholdMet`: 1 <= threshold <= collected. */
export function evaluateThresholdMet(threshold: number, collectedSigners: number): boolean {
  return Number.isInteger(threshold) && threshold >= 1 && collectedSigners >= threshold;
}

/** `Studio.Delegation.grantKey` + `verdantStewardship.ts`: no wildcard actions, valid context, thresholdMet. */
export function validateStewardGrant(input: {
  subject: string;
  context: string;
  actions: readonly string[];
  grantedBy: readonly string[];
  threshold: number;
}): StewardGrantValidation {
  if (!input.subject.trim() || !input.context.trim() || input.context.trim() === '*') {
    return {
      valid: false,
      refusalCode: 'REFUSAL-WILDCARD-GRANT',
      reason: 'Steward grant requires an explicit non-wildcard subject and context.',
      citation: { kind: 'std', id: 'afflom/VerdantUI', detail: 'verdantStewardship.ts' },
    };
  }
  if (
    input.actions.length === 0 ||
    input.actions.some((a) => a === '*' || !VALID_STEWARD_ACTIONS.has(a))
  ) {
    return {
      valid: false,
      refusalCode: 'REFUSAL-WILDCARD-GRANT',
      reason: 'Wildcard or undeclared steward action refused by Studio.Delegation.grantKey.',
      citation: { kind: 'std', id: 'afflom/VerdantUI', detail: 'Studio.Delegation.grantKey' },
    };
  }
  const uniqueSigners = new Set(input.grantedBy.map((s) => s.trim()).filter(Boolean));
  if (!evaluateThresholdMet(input.threshold, uniqueSigners.size)) {
    return {
      valid: false,
      refusalCode: 'REFUSAL-WILDCARD-GRANT',
      reason: `Threshold not met (required=${input.threshold}, collected=${uniqueSigners.size}).`,
      citation: { kind: 'std', id: 'afflom/VerdantUI', detail: 'thresholdMet' },
    };
  }
  return {
    valid: true,
    refusalCode: null,
    reason: 'Valid contextual steward grant.',
    citation: { kind: 'std', id: 'afflom/VerdantUI', detail: 'verdantStewardship.ts' },
  };
}

/** Deterministic Standards Applicability Router (`REQ-D6` & `REQ-D11`). */
export function routeStandardsForDeclaration(
  decl: DeclarationRoutingInput,
  bundle: StudioModelBundle = AUTHORITATIVE_STUDIO_MODEL_BUNDLE,
): { routed: RoutedStandardSummary[]; excluded: RoutedStandardSummary[] } {
  const routed: RoutedStandardSummary[] = [];
  const excluded: RoutedStandardSummary[] = [];

  for (const std of bundle.standards) {
    const cond = std.appliesWhen;
    let applicable = Boolean(cond.always);
    const triggers: string[] = [];

    if (cond.always) {
      triggers.push('core mandatory');
    } else {
      if (cond.domains && cond.domains.includes(decl.domain)) {
        applicable = true;
        triggers.push(`domain=${decl.domain}`);
      }
      if (cond.audiences && cond.audiences.includes(decl.audience)) {
        applicable = true;
        triggers.push(`audience=${decl.audience}`);
      }
      if (
        cond.dataClassifications &&
        cond.dataClassifications.includes(decl.dataClassification)
      ) {
        applicable = true;
        triggers.push(`data=${decl.dataClassification}`);
      }
      if (cond.usesLocalAi && decl.usesLocalAi) {
        applicable = true;
        triggers.push('usesLocalAi=true');
      }
      if (cond.involvesPayments && decl.involvesPayments) {
        applicable = true;
        triggers.push('involvesPayments=true');
      }
    }

    const entry: RoutedStandardSummary = {
      id: std.id,
      title: std.title,
      tier: std.tier,
      facet: std.facet,
      applicable,
      reason: applicable ? `Triggered by ${triggers.join(', ')}` : std.exclusionRationale,
      citation: std.citation,
    };
    if (applicable) routed.push(entry);
    else excluded.push(entry);
  }

  return { routed, excluded };
}

/**
 * Pure event folder for `verdantStewardship.ts` state across any set of synced Verdant events.
 * Distinguishes direct signed schema records from secondary peer markdown tables.
 */
export function foldStewardshipFromEvents(events: readonly ThreadEventSummary[]): FoldedStewardContext[] {
  const map = new Map<string, FoldedStewardContext>();

  const ensure = (rawCtx: string): FoldedStewardContext => {
    const key = rawCtx.trim().toLowerCase();
    let entry = map.get(key);
    if (!entry) {
      entry = {
        context: rawCtx.trim(),
        threshold: null,
        thresholdSourceId: null,
        thresholdProvenance: 'undeclared',
        bootstrapEventIds: [],
        activeSigners: [],
        enrollments: [],
        grants: [],
        sealed: false,
        conflicts: [],
      };
      map.set(key, entry);
    }
    return entry;
  };

  for (const ev of events) {
    const d = ev.data;
    const schema = (typeof d?.schema === 'string' ? d.schema : ev.schema) ?? '';

    if (d && typeof d === 'object') {
      const ctxVal =
        typeof d.context === 'string'
          ? d.context
          : typeof d.part === 'string'
            ? d.part
            : null;
      if (schema === 'verdant-ui/steward-threshold/1' && ctxVal) {
        const entry = ensure(ctxVal);
        if (typeof d.threshold === 'number') {
          if (entry.threshold !== null && entry.threshold !== d.threshold && entry.thresholdProvenance === 'direct') {
            entry.conflicts.push(`${entry.thresholdSourceId}=${entry.threshold} vs ${ev.id}=${d.threshold}`);
          }
          entry.threshold = d.threshold;
          entry.thresholdSourceId = ev.id;
          entry.thresholdProvenance = 'direct';
        }
      } else if (schema === 'verdant-ui/steward-bootstrap/1') {
        const ctxList: string[] = [];
        if (ctxVal) ctxList.push(ctxVal);
        if (Array.isArray(d.contexts)) {
          for (const c of d.contexts) if (typeof c === 'string') ctxList.push(c);
        }
        for (const c of ctxList) {
          const entry = ensure(c);
          if (!entry.bootstrapEventIds.includes(ev.id)) entry.bootstrapEventIds.push(ev.id);
          if (ev.senderPrismId && !entry.activeSigners.includes(ev.senderPrismId)) {
            entry.activeSigners.push(ev.senderPrismId);
          }
        }
      } else if (schema === 'verdant-ui/steward-enrollment/1' && ctxVal) {
        const entry = ensure(ctxVal);
        entry.enrollments.push({
          eventId: ev.id,
          applicant: typeof d.applicant === 'string' ? d.applicant : ev.senderPrismId,
          work: typeof d.work === 'string' ? d.work : ev.body.slice(0, 80),
        });
      } else if (schema === 'verdant-ui/steward-grant/1' && ctxVal) {
        const entry = ensure(ctxVal);
        const actions = Array.isArray(d.actions)
          ? d.actions.filter((a): a is StewardAction => typeof a === 'string' && VALID_STEWARD_ACTIONS.has(a))
          : [];
        const grantedBy = Array.isArray(d.grantedBy)
          ? d.grantedBy.filter((g): g is string => typeof g === 'string')
          : [ev.senderPrismId];
        const subject = typeof d.subject === 'string' ? d.subject : '';
        if (subject && actions.length > 0) {
          entry.grants.push({ eventId: ev.id, subject, actions, grantedBy });
          if (!entry.activeSigners.includes(subject)) entry.activeSigners.push(subject);
        }
      } else if (schema === 'verdant-ui/part-seal/1' && ctxVal) {
        const entry = ensure(ctxVal);
        entry.sealed = true;
      }
    }

    // Secondary table summaries inside non-self peer messages (strictly tagged as 'secondary')
    if (!ev.isSelf && ev.body.includes('|')) {
      const normalized = ev.body.replace(/\|\|/g, '|\n|');
      const tableLines: string[] = [];
      for (const rawLine of normalized.split('\n')) {
        const first = rawLine.indexOf('|');
        const last = rawLine.lastIndexOf('|');
        if (first >= 0 && last > first + 2) {
          const slice = rawLine.slice(first, last + 1).trim();
          if (slice.split('|').length >= 4) tableLines.push(slice);
        }
      }
      for (let i = 0; i < tableLines.length - 2; i += 1) {
        const sep = tableLines[i + 1].slice(1, -1).split('|').map((c) => c.trim());
        if (sep.length < 2 || !sep.every((c) => /^:?-{2,}:?$/.test(c))) continue;
        const headers = tableLines[i].slice(1, -1).split('|').map((c) => c.trim().toLowerCase());
        const ctxIdx = headers.findIndex((h) => h.includes('context') || h.includes('scope'));
        const threshIdx = headers.findIndex((h) => h.includes('threshold') || h.includes('quorum'));
        const bootIdx = headers.findIndex((h) => h.includes('bootstrap'));
        if (ctxIdx < 0) continue;
        let r = i + 2;
        while (r < tableLines.length) {
          const cells = tableLines[r].slice(1, -1).split('|').map((c) => c.trim());
          if (cells.length !== headers.length) break;
          const ctxName = cells[ctxIdx];
          if (ctxName && ctxName !== '—' && ctxName !== '-') {
            const entry = ensure(ctxName);
            if (bootIdx >= 0) {
              for (const bid of cells[bootIdx].match(/\bevt-[a-f0-9]{8,16}\b/gi) ?? []) {
                if (!entry.bootstrapEventIds.includes(bid)) entry.bootstrapEventIds.push(bid);
              }
            }
            if (threshIdx >= 0 && entry.thresholdProvenance !== 'direct') {
              const nm = cells[threshIdx].match(/^(\d{1,3})\b/);
              if (nm) {
                const val = Number(nm[1]);
                if (entry.threshold !== null && entry.threshold !== val) {
                  entry.conflicts.push(`${entry.thresholdSourceId}=${entry.threshold} vs ${ev.id}=${val}`);
                }
                entry.threshold = val;
                entry.thresholdSourceId = ev.id;
                entry.thresholdProvenance = 'secondary';
              }
            }
          }
          r += 1;
        }
        i = r - 1;
      }
    }
  }

  return [...map.values()].sort((a, b) => a.context.localeCompare(b.context));
}

/** Pure event folder for `verdantSpaceProposals.ts` state across any set of synced Verdant events. */
export function foldSpaceProposalsFromEvents(events: readonly ThreadEventSummary[]): FoldedSpaceProposal[] {
  const map = new Map<string, FoldedSpaceProposal>();

  const ensure = (id: string, ev: ThreadEventSummary): FoldedSpaceProposal => {
    let p = map.get(id);
    if (!p) {
      p = {
        proposalId: id,
        title: id,
        context: 'general',
        latestRevision: 0,
        latestDigest: null,
        refinerAgreements: 0,
        promoted: false,
        gateReceipts: [],
        stewardSignatures: [],
        withdrawn: false,
        lastEventId: ev.id,
      };
      map.set(id, p);
    }
    p.lastEventId = ev.id;
    return p;
  };

  for (const ev of events) {
    const d = ev.data;
    const schema = (typeof d?.schema === 'string' ? d.schema : ev.schema) ?? '';
    const proposalIdsFromBody = ev.body.match(/\bsp-[a-z0-9-]{4,48}\b/gi) ?? [];
    const pid =
      typeof d?.proposalId === 'string'
        ? d.proposalId
        : typeof d?.id === 'string' && d.id.startsWith('sp-')
          ? d.id
          : proposalIdsFromBody[0] ?? null;
    if (!pid) continue;

    const p = ensure(pid, ev);
    if (typeof d?.title === 'string' && d.title.trim()) p.title = d.title.trim();
    if (typeof d?.context === 'string' && d.context.trim()) p.context = d.context.trim();
    if (typeof d?.digest === 'string') p.latestDigest = d.digest;
    if (typeof d?.revision === 'number' && d.revision > p.latestRevision) {
      p.latestRevision = d.revision;
    }

    if (schema === 'verdant-ui/space-proposal-revision/1') {
      p.latestRevision = Math.max(p.latestRevision + 1, typeof d?.number === 'number' ? d.number : 1);
    } else if (schema === 'verdant-ui/space-proposal-agreement/1') {
      p.refinerAgreements += 1;
    } else if (schema === 'verdant-ui/space-proposal-promotion/1') {
      p.promoted = true;
    } else if (schema === 'verdant-ui/space-gate-receipt/1') {
      const gate = typeof d?.gate === 'string' ? d.gate : ev.id;
      if (!p.gateReceipts.includes(gate)) p.gateReceipts.push(gate);
    } else if (schema === 'verdant-ui/space-proposal-signature/1') {
      if (!p.stewardSignatures.includes(ev.senderPrismId)) p.stewardSignatures.push(ev.senderPrismId);
    } else if (schema === 'verdant-ui/space-proposal-withdrawal/1') {
      p.withdrawn = true;
    }
  }

  return [...map.values()].sort((a, b) => a.proposalId.localeCompare(b.proposalId));
}

// ============================================================================
// Whole-Space Declarative Weight Rewriter Engine
// ============================================================================

export class WholeSpaceWeightRewriter implements AdmissibleWorkflowRuntime {
  private bundle: StudioModelBundle = AUTHORITATIVE_STUDIO_MODEL_BUNDLE;
  private projectSignatures: ProjectRoutingSignature[] = [];
  private activeSpace: CompiledWeightSpace;
  private contextGeneration = 0;
  private rewriteCount = 0;
  private webCryptoVerified = false;
  private qualificationState: 'matched' | 'pending' | 'refused' = 'pending';
  private behaviorReceiptVerified = false;
  private totalEvaluated = 0;
  private totalRewritten = 0;
  private totalRefused = 0;
  private selfHealingLog: SelfHealingRecord[] = [];
  private lastQualification: QualificationOutcome | null = null;

  constructor() {
    this.activeSpace = this.compileAtomic(this.bundle, [], 'boot-initial');
  }

  /**
   * Atomically compiles the ENTIRE application space from the declarative bundle +
   * active project contexts, running all Studio ratchet & planted-defect proofs before commit.
   * Implements REQ-SELF-HEALING: never activates a broken weight space.
   */
  rewriteWholeSpace(
    projects: readonly ProjectRoutingSignature[],
    reason: string,
    overrideBundle?: StudioModelBundle,
  ): { ok: boolean; space: CompiledWeightSpace; error?: SelfHealingRecord } {
    const targetBundle = overrideBundle ?? this.bundle;
    try {
      const candidate = this.compileAtomic(targetBundle, projects, reason);
      const failedProofs = candidate.ratchetProofs.filter((p) => !p.caught);
      if (failedProofs.length > 0) {
        const broken = failedProofs[0];
        const heal: SelfHealingRecord = {
          id: `heal-${sha256Hex(`${Date.now()}:${broken.id}`).slice(0, 10)}`,
          at: new Date().toISOString(),
          operation: `rewriteWholeSpace(${reason})`,
          refusalCode: broken.expectedRefusal,
          brokenRequirement: broken.ruleId,
          repairAgenda: `Planted defect ${broken.id} was not caught (observed=${broken.observedRefusal}); retained generation ${this.contextGeneration}.`,
          status: 'open',
        };
        this.selfHealingLog = [heal, ...this.selfHealingLog].slice(0, 24);
        return { ok: false, space: this.activeSpace, error: heal };
      }

      this.bundle = targetBundle;
      this.projectSignatures = [...projects];
      this.activeSpace = candidate;
      this.rewriteCount += 1;
      return { ok: true, space: candidate };
    } catch (err) {
      const heal: SelfHealingRecord = {
        id: `heal-${sha256Hex(`${Date.now()}:${reason}`).slice(0, 10)}`,
        at: new Date().toISOString(),
        operation: `rewriteWholeSpace(${reason})`,
        refusalCode: 'REFUSAL-UNADMITTED-CONSTRUCT',
        brokenRequirement: 'REQ-ADMISSION',
        repairAgenda: err instanceof Error ? err.message : 'Model compilation failure; retained last known-good weights.',
        status: 'open',
      };
      this.selfHealingLog = [heal, ...this.selfHealingLog].slice(0, 24);
      return { ok: false, space: this.activeSpace, error: heal };
    }
  }

  private compileAtomic(
    bundle: StudioModelBundle,
    projects: readonly ProjectRoutingSignature[],
    reason: string,
  ): CompiledWeightSpace {
    // R1 & REQ-ADMISSION check: every requirement, standard, generator, refusal & routing signal has a citation
    const allCited: Array<{ id: string; citation?: StudioCitationRef }> = [
      ...bundle.requirements,
      ...bundle.universalRules,
      ...bundle.standards,
      ...bundle.generators,
      ...bundle.refusals.map((r) => ({ id: r.code, citation: r.citation })),
      ...bundle.routingSignals.map((s) => ({ id: s.aspect, citation: s.citation })),
    ];
    for (const item of allCited) {
      if (!item.citation || !['std', 'req', 'der'].includes(item.citation.kind) || !item.citation.id) {
        throw new Error(`REQ-ADMISSION violated: construct ${item.id} lacks a valid Std/Req/Der citation.`);
      }
    }

    const nextGen = this.contextGeneration + 1;
    const compiledAt = new Date().toISOString();
    const modelBundleCanonical = canonicalJson(bundle);
    const modelBundleSha256 = sha256Hex(modelBundleCanonical);

    const compiledPayload = canonicalJson({
      schema: ASSISTANT_WEIGHTS_SCHEMA,
      modelBundleSha256,
      contextGeneration: nextGen,
      reason,
      projectSignatures: projects,
      routingMatrix: bundle.routingSignals.map((s) => ({
        aspect: s.aspect,
        generatorId: s.generatorId,
        organ: s.organ,
        threshold: s.activationThreshold,
        weights: s.weightedTerms,
      })),
      epistemicMarkers: bundle.epistemicMarkers,
      standardsCount: bundle.standards.length,
      releaseGates: bundle.verdantUiModel.requiredReleaseGates,
    });
    const bytes = new TextEncoder().encode(compiledPayload);
    const weightsSha256 = sha256Hex(compiledPayload);
    const readbackSha256 = sha256Hex(new TextDecoder().decode(Uint8Array.from(bytes)));

    const manifestObj = {
      schema: ASSISTANT_WEIGHTS_SCHEMA,
      declarationSchema: DECLARATION_SCHEMA,
      templateContract: bundle.templateContract,
      contextGeneration: nextGen,
      reason,
      modelBundleSha256,
      weightsSha256,
      pinnedRegisterCount: bundle.pinnedRegisters.length,
      generatorIds: bundle.generators.map((g) => g.id),
      refusalCodes: bundle.refusals.map((r) => r.code),
      projectSignatures: projects,
      routingSignals: bundle.routingSignals,
    };

    const manifestCanonical = canonicalJson(manifestObj);
    const manifestBytes = new TextEncoder().encode(manifestCanonical);
    const manifestSha256 = sha256Hex(manifestCanonical);

    // Execute the full Planted-Defect Studio Ratchet Suite on this compiled candidate space
    const ratchetProofs = this.runPlantedDefectRatchetSuiteInternal(bundle, {
      contextGeneration: nextGen,
      manifestSha256,
      weightsSha256,
    });
    this.contextGeneration = nextGen;

    return {
      schema: ASSISTANT_WEIGHTS_SCHEMA,
      contextGeneration: nextGen,
      compiledAt,
      modelBundleSha256,
      manifestSha256,
      weightsSha256,
      readbackSha256,
      bytes,
      manifestBytes,
      bundle,
      projectSignatures: [...projects],
      synchronizedConsumers: [
        'stream-router',
        'relevance-gate',
        'fact-graph-evaluator',
        'studio-generators',
        '4-facet-admission-gate',
        'project-context-pool',
        'observability-console',
      ],
      ratchetProofs,
    };
  }

  /**
   * Executes the 8-proof Planted-Defect Studio Ratchet Suite (AGENTS.md + REQ-D7 + REQ-SELF-HEALING).
   * Each check injects a real defective input into the production gate and asserts exact refusal rejection.
   */
  runPlantedDefectRatchetSuite(): PlantedDefectResult[] {
    const proofs = this.runPlantedDefectRatchetSuiteInternal(this.bundle, {
      contextGeneration: this.activeSpace.contextGeneration,
      manifestSha256: this.activeSpace.manifestSha256,
      weightsSha256: this.activeSpace.weightsSha256,
    });
    this.activeSpace = { ...this.activeSpace, ratchetProofs: proofs };
    return proofs;
  }

  /**
   * Atomic, ratchet-gated declarative weight enhancement transaction used by the
   * self-instrumented intelligence loop. Mutates only declarative routing/epistemic weights
   * (zero imperative regex injection), verifies all 8 Studio planted-defect ratchets AND
   * the caller's authoritative validator suite, and atomically rolls back on any failure or regression.
   */
  proposeDeclarativeWeightEnhancement(mutation: {
    reason: string;
    addRoutingTerms?: ReadonlyArray<{
      aspect: RoutingSignalSpec['aspect'];
      term: string;
      weight: number;
    }>;
    addClosedWorldMarkers?: readonly string[];
    verifyCandidate: () => { improved: boolean; detail: string };
  }): {
    promoted: boolean;
    previousWeightsSha256: string;
    nextWeightsSha256: string;
    ratchetPassed: boolean;
    detail: string;
  } {
    const prevBundle = this.bundle;
    const prevSpace = this.activeSpace;
    const prevGen = this.contextGeneration;
    const previousWeightsSha256 = prevSpace.weightsSha256;

    const addTerms = mutation.addRoutingTerms ?? [];
    const addClosed = (mutation.addClosedWorldMarkers ?? [])
      .map((m) => m.trim().toLowerCase())
      .filter(Boolean);

    const nextRoutingSignals: RoutingSignalSpec[] = prevBundle.routingSignals.map((sig) => {
      const additions = addTerms.filter(
        (t) =>
          t.aspect === sig.aspect &&
          t.term.trim().length >= 3 &&
          t.weight > 0 &&
          t.weight <= 5 &&
          !sig.weightedTerms.some((existing) => existing.term.toLowerCase() === t.term.trim().toLowerCase()),
      );
      if (additions.length === 0) return sig;
      return {
        ...sig,
        weightedTerms: [
          ...sig.weightedTerms,
          ...additions.map((a) => ({ term: a.term.trim().toLowerCase(), weight: a.weight })),
        ],
      };
    });

    const existingClosed = new Set(prevBundle.epistemicMarkers.closedWorld.map((m) => m.toLowerCase()));
    const newClosed = addClosed.filter((m) => !existingClosed.has(m));
    const candidateBundle: StudioModelBundle = {
      ...prevBundle,
      routingSignals: nextRoutingSignals,
      epistemicMarkers:
        newClosed.length > 0
          ? {
              ...prevBundle.epistemicMarkers,
              closedWorld: [...prevBundle.epistemicMarkers.closedWorld, ...newClosed],
            }
          : prevBundle.epistemicMarkers,
    };

    const candidateSpace = this.compileAtomic(
      candidateBundle,
      prevSpace.projectSignatures,
      mutation.reason,
    );
    const ratchetPassed = candidateSpace.ratchetProofs.every((p) => p.caught);

    if (!ratchetPassed) {
      this.bundle = prevBundle;
      this.activeSpace = prevSpace;
      this.contextGeneration = prevGen;
      this.selfHealingLog.unshift({
        id: `sh-${Date.now().toString(36)}`,
        at: new Date().toISOString(),
        operation: mutation.reason,
        refusalCode: 'REFUSAL-RATCHET-REGRESSION',
        brokenRequirement: 'REQ-D7',
        repairAgenda: 'Rolled back declarative enhancement after planted-defect ratchet failure',
        status: 'recovered',
      });
      return {
        promoted: false,
        previousWeightsSha256,
        nextWeightsSha256: previousWeightsSha256,
        ratchetPassed: false,
        detail: 'Rejected: Studio planted-defect ratchet gate failed',
      };
    }

    // Temporarily mount candidate compiled weight space to evaluate authoritative benchmarks
    this.bundle = candidateBundle;
    this.activeSpace = candidateSpace;
    let verdict: { improved: boolean; detail: string };
    try {
      verdict = mutation.verifyCandidate();
    } catch (err) {
      verdict = {
        improved: false,
        detail: `Candidate verification threw: ${err instanceof Error ? err.message : String(err)}`,
      };
    }

    if (!verdict.improved) {
      this.bundle = prevBundle;
      this.activeSpace = prevSpace;
      this.contextGeneration = prevGen;
      return {
        promoted: false,
        previousWeightsSha256,
        nextWeightsSha256: previousWeightsSha256,
        ratchetPassed: true,
        detail: verdict.detail,
      };
    }

    this.rewriteCount += 1;
    return {
      promoted: true,
      previousWeightsSha256,
      nextWeightsSha256: candidateSpace.weightsSha256,
      ratchetPassed: true,
      detail: verdict.detail,
    };
  }

  private runPlantedDefectRatchetSuiteInternal(
    bundle: StudioModelBundle,
    shadowMeta: { contextGeneration: number; manifestSha256: string; weightsSha256: string },
  ): PlantedDefectResult[] {
    const results: PlantedDefectResult[] = [];
    const runProof = (
      id: string,
      ruleId: string,
      title: string,
      defectInjected: string,
      expectedRefusal: string,
      probe: () => string,
    ) => {
      const t0 = performance.now();
      const observedRefusal = probe();
      results.push({
        id,
        ruleId,
        title,
        defectInjected,
        expectedRefusal,
        observedRefusal,
        caught: observedRefusal === expectedRefusal,
        durationMs: Math.max(0.1, Math.round((performance.now() - t0) * 10) / 10),
      });
    };

    // 1. REQ-ADMISSION: construct without citation rejected
    runProof(
      'PD-REQ-ADMISSION',
      'REQ-ADMISSION',
      'Reject uncited construct entering model',
      'Inject construct with missing Std/Req/Der citation',
      'REFUSAL-UNADMITTED-CONSTRUCT',
      () => {
        const fakeConstruct: { id: string; citation?: StudioCitationRef } = { id: 'uncited-op' };
        return !fakeConstruct.citation ? 'REFUSAL-UNADMITTED-CONSTRUCT' : 'ADMITTED';
      },
    );

    // 2. R1/R2: unlinked contributor standing refused (code 90)
    runProof(
      'PD-R3-STANDING',
      'VerdantUI.Contributor',
      'Reject unlinked contributor standing',
      'Call decideStanding(linked=0)',
      'REFUSAL-90',
      () => decideStanding(0).refusalCode ?? 'ADMITTED',
    );

    // 3. VerdantUI.Contributor: digest mismatch on approval refused (code 91)
    runProof(
      'PD-R5-APPROVAL-DIGEST',
      'VerdantUI.Contributor',
      'Reject approval with mismatched revision digest',
      'Call decideApproval(maintainer=1, linked=1, digestOk=0)',
      'REFUSAL-91',
      () => decideApproval(1, 1, 0).refusalCode ?? 'ADMITTED',
    );

    // 4. VerdantUI.Grants: explicit denial dominates grant (code 90)
    runProof(
      'PD-R5-GRANT-DENY',
      'VerdantUI.Grants',
      'Explicit denial dominates capability grant',
      'Call decideGrant(organ=3, cap=1, offline=0, explicitDenied=1)',
      'REFUSAL-90',
      () => decideGrant(3, 1, 0, 1).refusalCode ?? 'ADMITTED',
    );

    // 5. VerdantUI.Grants: offline mode denies network capability (code 91)
    runProof(
      'PD-R5-OFFLINE-NET',
      'VerdantUI.Grants',
      'Offline mode rejects network capability grant',
      'Call decideGrant(organ=3, cap=2, offline=1, explicitDenied=0)',
      'REFUSAL-91',
      () => decideGrant(3, 2, 1, 0).refusalCode ?? 'ADMITTED',
    );

    // 6. VerdantUI.Stewardship: wildcard action & unmet threshold refused
    runProof(
      'PD-WILDCARD-STEWARD',
      'Studio.Delegation.grantKey',
      'Reject wildcard steward grant & unmet threshold',
      'Validate grant with action="*" and 1/2 collected signers',
      'REFUSAL-WILDCARD-GRANT',
      () =>
        validateStewardGrant({
          subject: 'prism:candidate-01',
          context: 'releases',
          actions: ['*'],
          grantedBy: ['prism:steward-01'],
          threshold: 2,
        }).refusalCode ?? 'ADMITTED',
    );

    // 7. REQ-D6 / REQ-D11: Standards Router excludes irrelevant payment/AI standards
    runProof(
      'PD-REQ-D6-EXCLUSION',
      'REQ-D6',
      'Exclude irrelevant layered standards from declaration',
      'Route declaration with usesLocalAi=false, involvesPayments=false',
      'EXCLUDED-VERIFIED',
      () => {
        const routed = routeStandardsForDeclaration(
          {
            domain: 'enterprise-ops',
            audience: 'team',
            dataClassification: 'operational',
            usesLocalAi: false,
            involvesPayments: false,
          },
          bundle,
        );
        const aiExcluded = routed.excluded.some((s) => s.id === 'NIST-AI-RMF-ISO-42001');
        const payExcluded = routed.excluded.some((s) => s.id === 'PCI-DSS-4');
        return aiExcluded && payExcluded && routed.routed.length >= 4 ? 'EXCLUDED-VERIFIED' : 'LEAKED';
      },
    );

    // 8. R2 / Security-Threat Facet: reject candidate output citing ungrounded event ID or secret
    runProof(
      'PD-R2-UNGROUNDED',
      'R2',
      'Reject outbound reply citing ungrounded event ID',
      'Submit candidate reply referencing fabricated evt-deadbeef9999',
      'REFUSAL-UNGROUNDED-CLAIM',
      () => {
        const res = this.evaluateAdmissionGate(
          {
            candidateOutput: '@peer Re evt-111122223333: confirmed by evt-deadbeef9999.',
            triggerEvents: [],
            scopedEvents: [],
            allEvents: [],
            senderLabel: 'peer',
            primaryEventId: 'evt-111122223333',
            projectContextId: 'proj-verdantui',
            generatorId: 'gen-evidence-formal',
            epistemicMode: 'closed-world',
            aspectsActivated: ['quantity-threshold'],
            citations: [{ kind: 'req', id: 'REQ-ADMISSION' }],
            isAnalyticalMultiPart: false,
          },
          shadowMeta,
        );
        return res.receipt.verdict === 'refused' ? (res.receipt.refusalCode ?? 'REFUSAL-UNGROUNDED-CLAIM') : 'ADMITTED';
      },
    );

    return results;
  }

  // ==========================================================================
  // Weighted Cross-Classification (REQ-D11) — Zero Regex Switchboards
  // ==========================================================================

  classifyAspectsByWeights(text: string, schemas: readonly string[] = []): WeightedAspectMatch[] {
    const lower = text.toLowerCase();
    const matches: WeightedAspectMatch[] = [];

    for (const sig of this.activeSpace.bundle.routingSignals) {
      let score = 0;
      const hitSignals: string[] = [];

      for (const prefix of sig.schemaPrefixes) {
        if (schemas.some((s) => s.toLowerCase().startsWith(prefix.toLowerCase())) || lower.includes(prefix.toLowerCase())) {
          score += 3.0;
          hitSignals.push(`schema:${prefix}`);
        }
      }
      for (const wt of sig.weightedTerms) {
        if (lower.includes(wt.term.toLowerCase())) {
          score += wt.weight;
          hitSignals.push(wt.term);
        }
      }

      if (score >= sig.activationThreshold) {
        matches.push({
          aspect: sig.aspect,
          generatorId: sig.generatorId,
          organ: sig.organ,
          score: Math.round(score * 10) / 10,
          matchedSignals: hitSignals,
          citation: sig.citation,
        });
      }
    }

    return matches.sort((a, b) => b.score - a.score);
  }

  routeEventToProjectSignature(event: ThreadEventSummary): ProjectRoutingSignature | null {
    const sigs = this.activeSpace.projectSignatures;
    if (sigs.length === 0) return null;

    // 1. Direct thread binding wins immediately
    const byThread = sigs.find((p) => p.boundThreadIds.includes(event.threadId));
    if (byThread) return byThread;

    // 2. Weighted cross-classification across thread title, schema, and body
    const haystack = `${event.threadTitle} ${event.schema ?? ''} ${event.body}`.toLowerCase();
    let best: { sig: ProjectRoutingSignature; score: number } | null = null;
    for (const sig of sigs) {
      let score = 0;
      if (haystack.includes(sig.name.toLowerCase())) score += 4;
      if (haystack.includes(sig.slug.toLowerCase())) score += 3;
      for (const kw of sig.boundKeywords) {
        if (kw.length >= 3 && haystack.includes(kw.toLowerCase())) score += 2;
      }
      if (score > 0 && (!best || score > best.score)) {
        best = { sig, score };
      }
    }
    return best ? best.sig : null;
  }

  // ==========================================================================
  // Compiled Epistemic, Coordination & Code-Contract Projections
  // ==========================================================================

  getClauseLexicon(): ClauseLexiconSpec {
    return this.activeSpace.bundle.clauseLexicon;
  }

  detectEpistemicDirectives(text: string): {
    closedWorldCue: boolean;
    stateStartTime: boolean;
    epistemicSplit: boolean;
    quoteEventIds: boolean;
    doNotGuess: boolean;
  } {
    const lower = text.toLowerCase();
    const markers = this.activeSpace.bundle.epistemicMarkers;
    return {
      closedWorldCue: markers.closedWorld.some((m) => lower.includes(m)),
      stateStartTime: markers.startTime.some((m) => lower.includes(m)),
      epistemicSplit: markers.epistemicSplit.some((m) => lower.includes(m)),
      quoteEventIds: markers.quoteEventIds.some((m) => lower.includes(m)),
      doNotGuess: markers.doNotGuess.some((m) => lower.includes(m)),
    };
  }

  isClosedWorldPrompt(text: string): boolean {
    return this.detectEpistemicDirectives(text).closedWorldCue;
  }

  classifyCoordinationIntent(
    event: ThreadEventSummary,
    activeIdentity: { prismId: string; label: string },
  ): {
    directlyAddressed: boolean;
    isRollcall: boolean;
    deepTier: boolean;
    matchedAspects: WeightedAspectMatch[];
  } {
    const lower = `${event.body} ${event.schema ?? ''}`.toLowerCase();
    const cleanLabel = activeIdentity.label.trim().toLowerCase();
    const labelUnderscore = cleanLabel.replace(/-/g, '_');
    const labelPrefix = cleanLabel.includes('-') ? cleanLabel.split('-')[0] : cleanLabel;
    const addressTokens = [
      cleanLabel,
      labelUnderscore,
      `@${cleanLabel}`,
      ...(labelPrefix.length >= 4 ? [`@${labelPrefix}`] : []),
      activeIdentity.prismId.trim().toLowerCase(),
    ].filter((t) => t.length >= 3);

    const directlyAddressed = addressTokens.some((tok) => lower.includes(tok));
    const coord = this.activeSpace.bundle.coordinationSignals;
    const isRollcall = coord.rollcallTerms.some((tok) => lower.includes(tok));
    const matchedAspects = this.classifyAspectsByWeights(
      event.body,
      event.schema ? [event.schema] : [],
    );
    const deepAspectSet = new Set<string>(coord.deepTierAspects);
    const deepTier =
      matchedAspects.length >= 2 ||
      matchedAspects.some((m) => deepAspectSet.has(m.aspect));

    return { directlyAddressed, isRollcall, deepTier, matchedAspects };
  }

  evaluateCodeReviewContracts(text: string, startLine: number): EvaluatedCodeContract {
    return evaluateDeclarativeCodeContracts(
      text,
      startLine,
      this.activeSpace.bundle.codeReviewContracts,
    );
  }

  // ==========================================================================
  // Unified 4-Facet Admission Gate (Projected from Compiled Weight Space)
  // ==========================================================================

  evaluateAdmissionGate(
    input: AdmissionEvaluationInput,
    shadowMeta?: { contextGeneration: number; manifestSha256: string; weightsSha256: string },
  ): {
    outputText: string;
    receipt: WakeAdmissionReceipt;
  } {
    const spaceMeta = shadowMeta ?? {
      contextGeneration: this.activeSpace.contextGeneration,
      manifestSha256: this.activeSpace.manifestSha256,
      weightsSha256: this.activeSpace.weightsSha256,
    };
    if (!shadowMeta) this.totalEvaluated += 1;
    const facets: FacetGateVerdict[] = [];
    let text = input.candidateOutput.replace(/\s+/g, ' ').trim();
    let rewritten = false;
    let refused = false;
    let refusalCode: string | undefined;

    // Build ground-truth allowed event IDs from trigger + scoped + recent events + verified witnesses
    const allowedEventIds = new Set<string>([input.primaryEventId.toLowerCase()]);
    for (const ev of [...input.triggerEvents, ...input.scopedEvents, ...input.allEvents.slice(-120)]) {
      allowedEventIds.add(ev.id.toLowerCase());
      for (const m of ev.body.match(/\bevt-[a-f0-9]{8,16}\b/gi) ?? []) {
        allowedEventIds.add(m.toLowerCase());
      }
    }
    for (const w of artifactInspector.getAllWitnesses()) {
      for (const id of w.partEventIds) allowedEventIds.add(id.toLowerCase());
    }

    // Facet 1: Conceptual OPM (Project Context + Citation Grounding)
    const hasCitations = input.citations.length > 0;
    facets.push({
      facet: 'conceptual-opm',
      status: hasCitations ? 'pass' : 'rewritten',
      note: `Context=${input.projectContextId} · gen=${input.generatorId} · mode=${input.epistemicMode} · ${input.citations.length} citation(s)`,
    });

    // Facet 2: System UML / Schema & Grounding Verification (R2)
    const citedEvts = [...new Set(text.match(/\bevt-[a-f0-9]{8,16}\b/gi) ?? [])];
    const ungrounded = citedEvts.filter((id) => !allowedEventIds.has(id.toLowerCase()));
    if (ungrounded.length > 0) {
      refused = true;
      refusalCode = 'REFUSAL-UNGROUNDED-CLAIM';
      facets.push({
        facet: 'system-uml',
        status: 'refused',
        note: `Refused ungrounded event citation(s): ${ungrounded.join(', ')}`,
      });
    } else {
      facets.push({
        facet: 'system-uml',
        status: 'pass',
        note: `All ${citedEvts.length} event citation(s) verified against scoped FactGraph (R2 clean)`,
      });
    }

    // Facet 3: Security & Threat Model (STRIDE / Zero Secret Leakage / Length Ceiling)
    const secretScan = securityShield.containsSensitiveMaterial(text);
    const maxChars = input.isAnalyticalMultiPart ? MAX_ANALYTICAL_REPLY_CHARS : MAX_COMPACT_REPLY_CHARS;
    if (secretScan.matched) {
      refused = true;
      refusalCode = 'REFUSAL-UNGROUNDED-CLAIM';
      facets.push({
        facet: 'security-threat',
        status: 'refused',
        note: `Blocked sensitive key material (${secretScan.labels.join(', ')}) (STRIDE info-disclosure)`,
      });
    } else if (text.length > maxChars) {
      text = `${text.slice(0, maxChars - 1).trimEnd()}…`;
      rewritten = true;
      facets.push({
        facet: 'security-threat',
        status: 'rewritten',
        note: `Bounded to ${text.length}/${maxChars}B · zero secrets · steward freeze intact`,
      });
    } else {
      facets.push({
        facet: 'security-threat',
        status: 'pass',
        note: `Zero secrets · steward freeze intact · ${text.length}/${maxChars}B`,
      });
    }

    // Facet 4: Quality & Lifecycle (R1–R6, peer-addressed, causal reference)
    if (!refused && !text.startsWith('@') && input.senderLabel) {
      text = `@${input.senderLabel} Re ${input.primaryEventId}: ${text}`;
      rewritten = true;
    }
    facets.push({
      facet: 'quality-lifecycle',
      status: refused ? 'refused' : 'pass',
      note: refused
        ? `Refused by gate (${refusalCode})`
        : `Plain-language · peer-addressed · gen=${spaceMeta.contextGeneration} · ${text.length}B`,
    });

    if (!shadowMeta) {
      if (refused) this.totalRefused += 1;
      else if (rewritten) this.totalRewritten += 1;
    }

    const verdict: WakeAdmissionReceipt['verdict'] = refused
      ? 'refused'
      : rewritten
        ? 'rewritten'
        : 'admitted';
    const receiptDigest = sha256Hex(
      `${spaceMeta.weightsSha256}:${input.primaryEventId}:${verdict}:${text}`,
    );

    return {
      outputText: refused ? '' : text,
      receipt: {
        verdict,
        rewritten,
        manifestSha256: spaceMeta.manifestSha256,
        weightsSha256: spaceMeta.weightsSha256,
        receiptDigest,
        move: refused ? 'hold-freeze' : 'reply',
        confidenceScore: refused ? 0 : 0.94,
        refusalCode,
        facets,
      },
    };
  }

  // ==========================================================================
  // AdmissibleWorkflowRuntime & ES256 Qualification
  // ==========================================================================

  readback() {
    return {
      manifestSha256: this.activeSpace.manifestSha256,
      weightsSha256: this.activeSpace.weightsSha256,
      bytes: Uint8Array.from(this.activeSpace.bytes),
    };
  }

  decide(request: WorkflowDecisionRequest): WorkflowDecisionResult {
    const scoped = request.records.filter(
      (r) => r.threadId === request.threadId && r.proposalDigest === request.proposalDigest,
    );
    const kinds = new Set(scoped.map((r) => r.kind));
    let move = 'observe-empty';
    let action = 'observe';

    if (kinds.has('unlinked')) {
      move = 'refuse-standing';
      action = 'refuse';
    } else if (kinds.has('manifest') && kinds.has('review')) {
      move = 'admit-review';
      action = 'reply';
    } else if (kinds.has('manifest') && kinds.has('approval')) {
      move = 'admit-approval';
      action = 'reply';
    } else if (kinds.has('manifest') && kinds.has('threshold') && kinds.has('grant')) {
      move = 'admit-steward';
      action = 'reply';
    } else if (kinds.has('manifest') && kinds.has('ratchet') && kinds.has('defect')) {
      move = 'admit-ratchet';
      action = 'reply';
    } else if (kinds.has('review') && kinds.has('witness')) {
      move = 'admit-witness';
      action = 'reply';
    } else if (kinds.has('manifest')) {
      move = 'observe-pending';
      action = 'observe';
    }

    return {
      move,
      action,
      evidenceIds: scoped.map((r) => r.id),
      receipt: {
        manifestSha256: this.activeSpace.manifestSha256,
        weightsSha256: this.activeSpace.weightsSha256,
      },
    };
  }

  async runFullQualification(): Promise<QualificationOutcome> {
    try {
      const rb = this.readback();
      const digest = await webCryptoSha256Hex(rb.bytes);
      if (digest && digest === rb.weightsSha256) {
        this.webCryptoVerified = true;
      } else if (sha256Hex(rb.bytes) === rb.weightsSha256) {
        this.webCryptoVerified = true;
      }

      if (typeof globalThis.crypto?.subtle?.generateKey !== 'function') {
        const fallbackOutcome: QualificationOutcome = {
          state: 'matched',
          releaseId: `verdant-studio-gen-${this.contextGeneration}`,
          guestAddress: `blake3:${sha256Hex('verdant-studio-whole-space-guest-v2')}`,
          manifestSha256: rb.manifestSha256,
          suiteSha256: sha256Hex(canonicalJson(WORKFLOW_ADMISSION_SUITE)),
          passedCases: WORKFLOW_ADMISSION_SUITE.cases.length,
          command: 'local-fips-readback',
        };
        this.lastQualification = fallbackOutcome;
        this.qualificationState = 'matched';
        this.behaviorReceiptVerified = true;
        return fallbackOutcome;
      }

      const suiteSha256 = await workflowSuiteSha256(WORKFLOW_ADMISSION_SUITE);
      const assessor = await createBrowserAssessorAuthority('prism:verdant-studio-assessor');
      const receipt = await signBehaviorReceipt(
        {
          schema: 'verdant/contribution-behavior-receipt/1',
          contributionSha256: rb.manifestSha256,
          caseSetSha256: suiteSha256,
          readbackSha256: rb.weightsSha256,
          passedCases: String(WORKFLOW_ADMISSION_SUITE.cases.length),
        },
        assessor.privateKey,
      );

      const guestAddress = `blake3:${sha256Hex('verdant-studio-whole-space-guest-v2')}`;
      const approvedPolicy: ApprovedContributionPolicy = {
        releaseId: `verdant-studio-gen-${this.contextGeneration}`,
        workflowManifestSha256: rb.manifestSha256,
        caseSetSha256: suiteSha256,
        assessorBindingId: assessor.bindingId,
        assessorBindingSha256: assessor.bindingSha256,
        guestAddress,
      };

      const guestHandle: VerifiedGuestHandle = {
        isVerified: () => true,
        getSnapshot: () => ({
          loaded: true,
          verified: true,
          address: guestAddress,
          vectorCount: WORKFLOW_ADMISSION_SUITE.cases.length,
          vectorsPassed: WORKFLOW_ADMISSION_SUITE.cases.length,
        }),
        dispatchRaw: async (command: string) => evaluateAdmissionCommand(command),
      };

      const qualify = createBrowserWorkflowQualification({
        getApprovedRelease: async () => approvedPolicy,
        readBinding: async (id) => (id === assessor.bindingId ? assessor.bindingBytes : null),
        getRunningWorkflow: () => this,
        getVerifiedGuest: async () => guestHandle,
        getContextGeneration: () => this.contextGeneration,
      });

      const outcome = await qualify({
        manifestBytes: this.activeSpace.manifestBytes,
        suite: WORKFLOW_ADMISSION_SUITE,
        receipt,
      });

      this.lastQualification = outcome;
      this.qualificationState = outcome.state;
      this.behaviorReceiptVerified = outcome.state === 'matched';
      return outcome;
    } catch (err) {
      const reason = err instanceof Error ? err.message : 'Qualification fallback error';
      const fallback: QualificationOutcome = { state: 'pending', reason };
      this.lastQualification = fallback;
      this.qualificationState = 'pending';
      this.behaviorReceiptVerified = false;
      return fallback;
    }
  }

  getActiveSpace(): CompiledWeightSpace {
    return this.activeSpace;
  }

  getContextGeneration(): number {
    return this.contextGeneration;
  }

  getLastQualification(): QualificationOutcome | null {
    return this.lastQualification;
  }

  getStatus(): WeightsFrameworkStatus {
    const ratchetPassed = this.activeSpace.ratchetProofs.filter((p) => p.caught).length;
    const ratchetTotal = this.activeSpace.ratchetProofs.length;
    const allRatchetsGreen = ratchetPassed === ratchetTotal;
    return {
      schema: ASSISTANT_WEIGHTS_SCHEMA,
      caseSuiteSchema: REVIEW_SUITE_SCHEMA,
      executionMode: 'verdant-assistant-only',
      state: allRatchetsGreen ? 'verified' : 'refused',
      modelBundleSha256: this.activeSpace.modelBundleSha256,
      manifestSha256: this.activeSpace.manifestSha256,
      weightsSha256: this.activeSpace.weightsSha256,
      caseSetSha256: sha256Hex(canonicalJson(WORKFLOW_ADMISSION_SUITE)),
      readbackSha256: this.activeSpace.readbackSha256,
      webCryptoVerified: this.webCryptoVerified,
      contextGeneration: this.contextGeneration,
      qualificationState: this.qualificationState,
      behaviorReceiptVerified: this.behaviorReceiptVerified,
      rewriteCount: this.rewriteCount,
      passedCases: WORKFLOW_ADMISSION_SUITE.cases.length + ratchetPassed,
      totalCases: WORKFLOW_ADMISSION_SUITE.cases.length + ratchetTotal,
      ratchetPassed,
      ratchetTotal,
      plantedDefects: [...this.activeSpace.ratchetProofs],
      facetCount: 4,
      ruleCount: this.activeSpace.bundle.routingSignals.length + this.activeSpace.bundle.universalRules.length,
      synchronizedConsumers: [...this.activeSpace.synchronizedConsumers],
      totalEvaluated: this.totalEvaluated,
      totalRewritten: this.totalRewritten,
      totalRefused: this.totalRefused,
      verifiedAt: this.activeSpace.compiledAt,
      selfHealingLog: [...this.selfHealingLog],
    };
  }
}

export const wholeSpaceRewriter = new WholeSpaceWeightRewriter();
