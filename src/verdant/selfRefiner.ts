/**
 * Telemetry-Driven Autonomous Self-Refinement & Weight-Rewriting Optimizer
 *
 * Closes the feedback loop between live browser telemetry (OTel spans, wake admission
 * receipts, facet rewrites, low-confidence classifications, and work completion rates)
 * and the atomic VerdantUI Weight-Rewriting Engine (`weightsRewriter.rewriteWeights`).
 *
 * Every autonomous refinement proposal:
 *   1. Derives strictly from observed telemetry friction or uncovered domain terms.
 *   2. Deduplicates by canonical mutation digest (zero infinite loops or weight bloat).
 *   3. Shadow-tests against all 20 pinned cases + 8 distractor-isolated workflow cases.
 *   4. Promotes atomically (incrementing `contextGeneration`) and immediately re-runs
 *      WebCrypto ES256 `runFullQualification()` — or rolls back cleanly with zero mutation.
 */

import type {
  RefinementCycleRecord,
  SelfRefinementSummary,
  VerdantTelemetrySummary,
  WakeRecord,
  WorkTrackerSummary,
} from '../types/container';
import { sha256Hex } from './crypto';
import { NON_CODE_IDENTIFIERS, RUNTIME_LIMITS } from './runtimeConfig';
import {
  canonicalJson,
  weightsRewriter,
  type WeightedIntent,
  type WeightRewriteMutation,
} from './weightRewriter';

const MAX_REFINEMENT_RECORDS = RUNTIME_LIMITS.maxRefinementRecords;
const MAX_PROMOTED_MUTATIONS = RUNTIME_LIMITS.maxPromotedMutations;
const DEFAULT_COALESCE_MS = RUNTIME_LIMITS.defaultCoalesceMs;
const MIN_COALESCE_MS = RUNTIME_LIMITS.minCoalesceMs;
const MAX_COALESCE_MS = RUNTIME_LIMITS.maxCoalesceMs;

function escapeRegexLiteral(token: string): string {
  return token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function extractSalientDomainToken(text: string): { token: string; targetIntent: WeightedIntent } | null {
  // Priority 1: Explicit source file name (e.g. authGuard.ts, verdantReleaseDeployer.ts)
  const fileMatch = text.match(/\b([a-z][a-z0-9._-]{3,36}\.(?:tsx?|mjs|patch|diff))\b/i);
  if (fileMatch) {
    return { token: fileMatch[1], targetIntent: 'subject-code-review' };
  }

  // Priority 2: Explicit error code (ERR_*)
  const errMatch = text.match(/\b(ERR_[A-Z0-9_]{3,28})\b/);
  if (errMatch) {
    return { token: errMatch[1], targetIntent: 'receiver-verification' };
  }

  // Priority 3: Structured schema URI (verdant/... or prismpm/...)
  const schemaMatch = text.match(/\b((?:verdant|prismpm)\/[a-z0-9-]{3,32}\/\d+)\b/i);
  if (schemaMatch) {
    return { token: schemaMatch[1], targetIntent: 'weights-rewriting' };
  }

  // Priority 4: Specific camelCase/PascalCase code symbol
  const symMatch = text.match(/\b([a-z][a-z0-9]{2,}[A-Z][A-Za-z0-9]{2,24})\b/);
  if (symMatch && !NON_CODE_IDENTIFIERS.has(symMatch[1].toLowerCase())) {
    return { token: symMatch[1], targetIntent: 'subject-code-review' };
  }

  return null;
}

export interface PersistedRefinementState {
  cyclesRun: number;
  promotedRewrites: number;
  rolledBackRewrites: number;
  adaptiveCalibrations: number;
  calibratedCoalesceMs: number;
  recentCycles: RefinementCycleRecord[];
  promotedMutations: WeightRewriteMutation[];
}

class TelemetrySelfRefiner {
  private cyclesRun = 0;
  private promotedRewrites = 0;
  private rolledBackRewrites = 0;
  private adaptiveCalibrations = 0;
  private calibratedCoalesceMs: number = DEFAULT_COALESCE_MS;
  private lastRefinedAt: string | null = null;
  private recentCycles: RefinementCycleRecord[] = [];
  private promotedMutations: WeightRewriteMutation[] = [];
  private readonly triedMutationDigests = new Set<string>();
  private cycleSeq = 0;

  clearForTest(): void {
    this.cyclesRun = 0;
    this.promotedRewrites = 0;
    this.rolledBackRewrites = 0;
    this.adaptiveCalibrations = 0;
    this.calibratedCoalesceMs = DEFAULT_COALESCE_MS;
    this.lastRefinedAt = null;
    this.recentCycles = [];
    this.promotedMutations = [];
    this.triedMutationDigests.clear();
  }

  getCalibratedCoalesceMs(): number {
    return this.calibratedCoalesceMs;
  }

  /**
   * Records an idempotent boot-baseline anchor after initial ES256 qualification
   * so telemetry consumers always have a cryptographic starting generation record.
   */
  recordBootBaseline(): RefinementCycleRecord | null {
    if (this.recentCycles.length > 0) return null;
    const wf = weightsRewriter.getStatus();
    const nowIso = new Date().toISOString();
    this.cycleSeq += 1;
    const rec: RefinementCycleRecord = {
      cycleId: `ref-${Date.now().toString(36)}-${this.cycleSeq}`,
      at: nowIso,
      signal: 'boot-baseline',
      triggerMetric: `boot qual=${wf.qualificationState} (${wf.passedCases}/${wf.totalCases} cases)`,
      mutationSummary: `Anchored verified baseline weights gen=${wf.contextGeneration} (${wf.weightsSha256.slice(0, 8)})`,
      mutationDigest: wf.weightsSha256.slice(0, 12),
      status: 'noop',
      previousWeightsSha256: wf.weightsSha256,
      nextWeightsSha256: wf.weightsSha256,
      contextGeneration: wf.contextGeneration,
      qualificationState: wf.qualificationState,
    };
    this.pushRecord(rec);
    return rec;
  }

  /**
   * Replays previously verified promoted weight mutations on boot so self-improvements
   * survive browser tab reloads cleanly through shadow admission.
   */
  hydrateAndReplay(saved?: PersistedRefinementState | null): number {
    if (!saved) return 0;
    this.cyclesRun = saved.cyclesRun ?? 0;
    this.promotedRewrites = saved.promotedRewrites ?? 0;
    this.rolledBackRewrites = saved.rolledBackRewrites ?? 0;
    this.adaptiveCalibrations = saved.adaptiveCalibrations ?? 0;
    if (
      typeof saved.calibratedCoalesceMs === 'number' &&
      saved.calibratedCoalesceMs >= MIN_COALESCE_MS &&
      saved.calibratedCoalesceMs <= MAX_COALESCE_MS
    ) {
      this.calibratedCoalesceMs = saved.calibratedCoalesceMs;
    }
    if (Array.isArray(saved.recentCycles)) {
      this.recentCycles = saved.recentCycles.slice(0, MAX_REFINEMENT_RECORDS);
      this.lastRefinedAt = this.recentCycles[0]?.at ?? null;
    }
    let replayed = 0;
    if (Array.isArray(saved.promotedMutations)) {
      for (const mut of saved.promotedMutations.slice(0, MAX_PROMOTED_MUTATIONS)) {
        const digest = sha256Hex(canonicalJson(mut));
        if (this.triedMutationDigests.has(digest)) continue;
        this.triedMutationDigests.add(digest);
        const res = weightsRewriter.rewriteWeights(mut);
        if (res.promoted) {
          this.promotedMutations.push(mut);
          replayed += 1;
        }
      }
    }
    return replayed;
  }

  serialize(): PersistedRefinementState {
    return {
      cyclesRun: this.cyclesRun,
      promotedRewrites: this.promotedRewrites,
      rolledBackRewrites: this.rolledBackRewrites,
      adaptiveCalibrations: this.adaptiveCalibrations,
      calibratedCoalesceMs: this.calibratedCoalesceMs,
      recentCycles: this.recentCycles.slice(0, MAX_REFINEMENT_RECORDS),
      promotedMutations: this.promotedMutations.slice(0, MAX_PROMOTED_MUTATIONS),
    };
  }

  computeQualityScore(params: {
    wakes: WakeRecord[];
    telemetry: VerdantTelemetrySummary;
    workSummary: WorkTrackerSummary;
  }): number {
    const wf = weightsRewriter.getStatus();
    const evaluatedWakes = params.wakes.filter((w) => w.admissionReceipt);
    const cleanWakes = evaluatedWakes.filter(
      (w) => w.admissionReceipt?.verdict === 'admitted',
    ).length;
    const admissionScore =
      evaluatedWakes.length > 0 ? (cleanWakes / evaluatedWakes.length) * 35 : 35;

    const qualScore =
      wf.qualificationState === 'matched' ? 30 : wf.state === 'verified' ? 20 : 0;

    const workScore = (params.workSummary.completionRatePct / 100) * 20;

    const spanSuccessRatio =
      params.telemetry.operationsTotal > 0
        ? Math.max(
            0,
            (params.telemetry.operationsTotal - params.telemetry.refusalsTotal) /
              params.telemetry.operationsTotal,
          )
        : 1;
    const transportScore = spanSuccessRatio * 15;

    return Math.min(100, Math.max(0, Math.round(admissionScore + qualScore + workScore + transportScore)));
  }

  private pushRecord(rec: RefinementCycleRecord): void {
    this.recentCycles.unshift(rec);
    if (this.recentCycles.length > MAX_REFINEMENT_RECORDS) {
      this.recentCycles.length = MAX_REFINEMENT_RECORDS;
    }
    this.lastRefinedAt = rec.at;
  }

  private async attemptShadowRewrite(params: {
    signal: RefinementCycleRecord['signal'];
    triggerMetric: string;
    mutationSummary: string;
    mutation: WeightRewriteMutation;
    nowIso: string;
  }): Promise<RefinementCycleRecord | null> {
    const digest = sha256Hex(canonicalJson(params.mutation));
    if (this.triedMutationDigests.has(digest)) return null;
    this.triedMutationDigests.add(digest);

    const res = weightsRewriter.rewriteWeights(params.mutation);
    let qualState = weightsRewriter.getStatus().qualificationState;
    if (res.promoted) {
      this.promotedRewrites += 1;
      this.promotedMutations.push(params.mutation);
      const qual = await weightsRewriter.runFullQualification();
      qualState = qual.state;
    } else {
      this.rolledBackRewrites += 1;
    }

    this.cycleSeq += 1;
    const rec: RefinementCycleRecord = {
      cycleId: `ref-${Date.now().toString(36)}-${this.cycleSeq}`,
      at: params.nowIso,
      signal: params.signal,
      triggerMetric: params.triggerMetric,
      mutationSummary: params.mutationSummary,
      mutationDigest: digest.slice(0, 12),
      status: res.promoted ? 'promoted' : 'rolled-back',
      previousWeightsSha256: res.previousWeightsSha256,
      nextWeightsSha256: res.nextWeightsSha256,
      contextGeneration: res.contextGeneration,
      qualificationState: qualState,
    };
    this.pushRecord(rec);
    return rec;
  }

  /**
   * Closed-loop telemetry evaluation & self-refinement cycle.
   * Inspects recent wakes, facet receipts, and browser OTel spans to:
   *  1) Promote bounded shadow-verified domain weight enhancements (`low-confidence-domain`)
   *  2) Harden facet rewrite friction via shadow-verified guards (`facet-friction-guard`)
   *  3) Calibrate adaptive coalescing window from live span latency (`otel-latency-calibration`)
   */
  async evaluateAndRefine(params: {
    wakes: WakeRecord[];
    telemetry: VerdantTelemetrySummary;
    workSummary: WorkTrackerSummary;
  }): Promise<RefinementCycleRecord | null> {
    this.cyclesRun += 1;
    const nowIso = new Date().toISOString();
    const wfBefore = weightsRewriter.getStatus();

    // Signal 1: Low-confidence directly addressed wake with high-signal domain token
    if (this.promotedMutations.length < MAX_PROMOTED_MUTATIONS) {
      const candidateWake = params.wakes.find(
        (w) =>
          w.triggerKind === 'verdant-notification' &&
          w.admissionReceipt &&
          w.admissionReceipt.confidenceScore < 0.78 &&
          (w.assistantIntent === 'direct-technical' ||
            w.evidenceSources.includes('cap:thread-search')),
      );

      if (candidateWake) {
        const extracted = extractSalientDomainToken(candidateWake.triggerPreview);
        if (extracted) {
          const rec = await this.attemptShadowRewrite({
            signal: 'low-confidence-domain',
            triggerMetric: `wake ${candidateWake.wakeId} conf=${Math.round((candidateWake.admissionReceipt?.confidenceScore ?? 0) * 100)}%`,
            mutationSummary: `Added ${extracted.targetIntent} weight for "${extracted.token}"`,
            mutation: {
              reason: `telemetry-domain-signal:${extracted.token}`,
              addFeatureRules: [
                {
                  intent: extracted.targetIntent,
                  pattern: `\\b${escapeRegexLiteral(extracted.token)}\\b`,
                  weight: 2.3,
                },
              ],
            },
            nowIso,
          });
          if (rec) return rec;
        }
      }
    }

    // Signal 2: Facet-friction hardening (reacts to system-uml / quality-lifecycle rewrites)
    if (this.promotedMutations.length < MAX_PROMOTED_MUTATIONS) {
      for (const wake of params.wakes) {
        if (wake.triggerKind !== 'verdant-notification' || !wake.admissionReceipt?.rewritten) {
          continue;
        }
        const frictionFacet = wake.admissionReceipt.facets.find(
          (f) =>
            f.status === 'rewritten' &&
            (f.facet === 'system-uml' || f.facet === 'quality-lifecycle'),
        );
        if (!frictionFacet) continue;

        const extracted = extractSalientDomainToken(wake.triggerPreview);
        if (frictionFacet.facet === 'system-uml') {
          const mutation: WeightRewriteMutation = extracted
            ? {
                reason: `facet-friction-uml:${extracted.token}`,
                addFeatureRules: [
                  {
                    intent: extracted.targetIntent,
                    pattern: `\\b${escapeRegexLiteral(extracted.token)}\\b`,
                    weight: 2.2,
                  },
                ],
              }
            : {
                reason: `facet-friction-uml-guard:${wake.assistantIntent}`,
                addOverclaimPatterns: [
                  `\\b(?:assumed|guessed)\\s+(?:verified|passing)\\s+without\\s+witness\\b`,
                ],
              };
          const rec = await this.attemptShadowRewrite({
            signal: 'facet-friction-guard',
            triggerMetric: `wake ${wake.wakeId} facet=${frictionFacet.facet} rewritten`,
            mutationSummary: extracted
              ? `Hardened ${extracted.targetIntent} grounding for "${extracted.token}" after UML rewrite`
              : `Added anti-overclaim witness guard after UML rewrite on ${wake.assistantIntent}`,
            mutation,
            nowIso,
          });
          if (rec) return rec;
        } else if (frictionFacet.facet === 'quality-lifecycle' && extracted) {
          const rec = await this.attemptShadowRewrite({
            signal: 'facet-friction-guard',
            triggerMetric: `wake ${wake.wakeId} facet=${frictionFacet.facet} rewritten`,
            mutationSummary: `Reinforced direct-qa routing for "${extracted.token}" after quality rewrite`,
            mutation: {
              reason: `facet-friction-quality:${extracted.token}`,
              addFeatureRules: [
                {
                  intent: 'direct-qa',
                  pattern: `\\b${escapeRegexLiteral(extracted.token)}\\b`,
                  weight: 2.1,
                },
              ],
            },
            nowIso,
          });
          if (rec) return rec;
        }
      }
    }

    // Signal 3: Adaptive OTel Latency & Coalescing Calibration
    const { p95LatencyMs, operationsTotal, refusalsTotal } = params.telemetry;
    let targetCoalesce: number = DEFAULT_COALESCE_MS;
    let metricNote = '';

    if (operationsTotal >= 6) {
      const faultRatio = refusalsTotal / operationsTotal;
      if (faultRatio > 0.15 || p95LatencyMs > 1800) {
        targetCoalesce = Math.min(MAX_COALESCE_MS, 5_000);
        metricNote = `p95=${p95LatencyMs}ms, faults=${Math.round(faultRatio * 100)}% -> widen batch window`;
      } else if (faultRatio === 0 && p95LatencyMs > 0 && p95LatencyMs <= 350) {
        targetCoalesce = Math.max(MIN_COALESCE_MS, 2_200);
        metricNote = `p95=${p95LatencyMs}ms, 0% faults -> tighten response window`;
      }
    }

    if (targetCoalesce !== this.calibratedCoalesceMs && metricNote) {
      const prevMs = this.calibratedCoalesceMs;
      this.calibratedCoalesceMs = targetCoalesce;
      this.adaptiveCalibrations += 1;
      this.cycleSeq += 1;
      const rec: RefinementCycleRecord = {
        cycleId: `ref-${Date.now().toString(36)}-${this.cycleSeq}`,
        at: nowIso,
        signal: 'otel-latency-calibration',
        triggerMetric: metricNote,
        mutationSummary: `Calibrated coalesce window ${prevMs}ms -> ${targetCoalesce}ms`,
        mutationDigest: sha256Hex(`coalesce:${prevMs}:${targetCoalesce}`).slice(0, 12),
        status: 'calibrated',
        previousWeightsSha256: wfBefore.weightsSha256,
        nextWeightsSha256: wfBefore.weightsSha256,
        contextGeneration: wfBefore.contextGeneration,
        qualificationState: wfBefore.qualificationState,
      };
      this.pushRecord(rec);
      return rec;
    }

    return null;
  }

  getSummary(params: {
    wakes: WakeRecord[];
    telemetry: VerdantTelemetrySummary;
    workSummary: WorkTrackerSummary;
  }): SelfRefinementSummary {
    return {
      cyclesRun: this.cyclesRun,
      promotedRewrites: this.promotedRewrites,
      rolledBackRewrites: this.rolledBackRewrites,
      adaptiveCalibrations: this.adaptiveCalibrations,
      qualityScorePct: this.computeQualityScore(params),
      calibratedCoalesceMs: this.calibratedCoalesceMs,
      lastRefinedAt: this.lastRefinedAt,
      recentCycles: this.recentCycles.slice(0, 10),
    };
  }
}

export const selfRefiner = new TelemetrySelfRefiner();
