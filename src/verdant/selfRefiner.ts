/**
 * Declarative Telemetry-Driven Self-Calibration & Whole-Space Sync Recorder
 *
 * Synchronized strictly with `wholeSpaceRewriter` (zero regex rule injection,
 * zero ad-hoc feature heuristics). Tracks:
 *  - Boot ES256 baseline anchor
 *  - Project Verdant Studio Context topology rewrites
 *  - Upstream model drift-sync rewrites
 *  - Adaptive OTel latency coalescing calibration
 */

import type {
  RefinementCycleRecord,
  SelfRefinementSummary,
  VerdantTelemetrySummary,
  WakeRecord,
  WorkTrackerSummary,
} from '../types/container';
import { sha256Hex } from './crypto';
import { RUNTIME_PARAMS } from './runtimeConfig';
import { wholeSpaceRewriter } from './wholeSpaceRewriter';

const MAX_REFINEMENT_RECORDS = RUNTIME_PARAMS.maxRefinementRecords;
const DEFAULT_COALESCE_MS = RUNTIME_PARAMS.coalesceDefaultMs;
const MIN_COALESCE_MS = RUNTIME_PARAMS.coalesceMinMs;
const MAX_COALESCE_MS = RUNTIME_PARAMS.coalesceMs;

export interface PersistedRefinementState {
  cyclesRun: number;
  promotedRewrites: number;
  rolledBackRewrites: number;
  adaptiveCalibrations: number;
  calibratedCoalesceMs: number;
  recentCycles: RefinementCycleRecord[];
}

export class TelemetrySelfRefiner {
  private cyclesRun = 0;
  private promotedRewrites = 0;
  private rolledBackRewrites = 0;
  private adaptiveCalibrations = 0;
  private calibratedCoalesceMs: number = DEFAULT_COALESCE_MS;
  private lastRefinedAt: string | null = null;
  private recentCycles: RefinementCycleRecord[] = [];
  private cycleSeq = 0;

  clearForTest(): void {
    this.cyclesRun = 0;
    this.promotedRewrites = 0;
    this.rolledBackRewrites = 0;
    this.adaptiveCalibrations = 0;
    this.calibratedCoalesceMs = DEFAULT_COALESCE_MS;
    this.lastRefinedAt = null;
    this.recentCycles = [];
  }

  getCalibratedCoalesceMs(): number {
    return this.calibratedCoalesceMs;
  }

  recordBootBaseline(): RefinementCycleRecord | null {
    if (this.recentCycles.length > 0) return null;
    const wf = wholeSpaceRewriter.getStatus();
    const nowIso = new Date().toISOString();
    this.cycleSeq += 1;
    const rec: RefinementCycleRecord = {
      cycleId: `ref-${Date.now().toString(36)}-${this.cycleSeq}`,
      at: nowIso,
      signal: 'boot-baseline',
      triggerMetric: `ratchet=${wf.ratchetPassed}/${wf.ratchetTotal} · qual=${wf.qualificationState}`,
      mutationSummary: `Compiled whole-space weights gen=${wf.contextGeneration} (${wf.weightsSha256.slice(0, 10)})`,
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

  recordWholeSpaceEvent(params: {
    signal: 'context-mutation' | 'drift-sync';
    triggerMetric: string;
    mutationSummary: string;
    previousWeightsSha256: string;
    nextWeightsSha256: string;
    promoted: boolean;
  }): RefinementCycleRecord {
    const wf = wholeSpaceRewriter.getStatus();
    const nowIso = new Date().toISOString();
    this.cyclesRun += 1;
    if (params.promoted) {
      this.promotedRewrites += 1;
    } else {
      this.rolledBackRewrites += 1;
    }
    this.cycleSeq += 1;
    const rec: RefinementCycleRecord = {
      cycleId: `ref-${Date.now().toString(36)}-${this.cycleSeq}`,
      at: nowIso,
      signal: params.signal,
      triggerMetric: params.triggerMetric,
      mutationSummary: params.mutationSummary,
      mutationDigest: params.nextWeightsSha256.slice(0, 12),
      status: params.promoted ? 'promoted' : 'rolled-back',
      previousWeightsSha256: params.previousWeightsSha256,
      nextWeightsSha256: params.nextWeightsSha256,
      contextGeneration: wf.contextGeneration,
      qualificationState: wf.qualificationState,
    };
    this.pushRecord(rec);
    return rec;
  }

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
    return 0;
  }

  serialize(): PersistedRefinementState {
    return {
      cyclesRun: this.cyclesRun,
      promotedRewrites: this.promotedRewrites,
      rolledBackRewrites: this.rolledBackRewrites,
      adaptiveCalibrations: this.adaptiveCalibrations,
      calibratedCoalesceMs: this.calibratedCoalesceMs,
      recentCycles: this.recentCycles.slice(0, MAX_REFINEMENT_RECORDS),
    };
  }

  computeQualityScore(params: {
    wakes: WakeRecord[];
    telemetry: VerdantTelemetrySummary;
    workSummary: WorkTrackerSummary;
  }): number {
    const wf = wholeSpaceRewriter.getStatus();
    const evaluatedWakes = params.wakes.filter((w) => w.admissionReceipt);
    const cleanWakes = evaluatedWakes.filter(
      (w) => w.admissionReceipt?.verdict === 'admitted',
    ).length;
    const admissionScore =
      evaluatedWakes.length > 0 ? (cleanWakes / evaluatedWakes.length) * 35 : 35;

    const ratchetRatio = wf.ratchetTotal > 0 ? wf.ratchetPassed / wf.ratchetTotal : 0;
    const qualScore =
      (wf.qualificationState === 'matched' ? 15 : wf.state === 'verified' ? 10 : 0) +
      ratchetRatio * 15;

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

  /**
   * Closed-loop OTel latency calibration without injecting ad-hoc regex rules.
   */
  async evaluateAndRefine(params: {
    wakes: WakeRecord[];
    telemetry: VerdantTelemetrySummary;
    workSummary: WorkTrackerSummary;
  }): Promise<RefinementCycleRecord | null> {
    this.cyclesRun += 1;
    const nowIso = new Date().toISOString();
    const wfBefore = wholeSpaceRewriter.getStatus();

    const { p95LatencyMs, operationsTotal, refusalsTotal } = params.telemetry;
    let targetCoalesce: number = DEFAULT_COALESCE_MS;
    let metricNote = '';

    if (operationsTotal >= RUNTIME_PARAMS.refinerMinOperations) {
      const faultRatio = refusalsTotal / operationsTotal;
      if (faultRatio > RUNTIME_PARAMS.refinerFaultRatioPercent / 100 || p95LatencyMs > RUNTIME_PARAMS.refinerSlowP95Ms) {
        targetCoalesce = Math.min(MAX_COALESCE_MS, RUNTIME_PARAMS.refinerWidenMs);
        metricNote = `p95=${p95LatencyMs}ms, faults=${Math.round(faultRatio * 100)}% -> widen batch window`;
      } else if (faultRatio === 0 && p95LatencyMs > 0 && p95LatencyMs <= RUNTIME_PARAMS.refinerFastP95Ms) {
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
