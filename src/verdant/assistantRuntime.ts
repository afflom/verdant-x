import type {
  AssistantEngineStatus,
  AssistantMetrics,
  DeploymentInfo,
  EngineMode,
  RoutingTier,
  ThreadEventSummary,
  VerdantTelemetrySummary,
  WakeAdmissionReceipt,
} from '../types/container';
import { runVerdantAssistant } from './verdantAssistant';

export interface WakeExecutionInput {
  triggerKind: 'boot-self-check' | 'verdant-notification' | 'push-inbox';
  routingTier: RoutingTier;
  gateReason: string;
  triggerEvents: ThreadEventSummary[];
  recentEvents: ThreadEventSummary[];
  telemetry: VerdantTelemetrySummary;
  deployment: DeploymentInfo;
}

export interface WakeExecutionResult {
  engineUsed: EngineMode;
  routingTier: RoutingTier;
  assistantIntent: string | null;
  evidenceSources: string[];
  modelLabel: string;
  latencyMs: number;
  shouldReply: boolean;
  decisionSummary: string;
  outputText: string;
  admissionReceipt: WakeAdmissionReceipt;
}

const MAX_LATENCY_SAMPLES = 100;

/**
 * Pure Client-Side Verdant Assistant Runtime Engine.
 * Zero external LLMs, zero external Node processes, deterministic sub-5ms browser synthesis.
 */
export class VerdantAssistantRuntimeEngine {
  private readonly engineName = 'Verdant Assistant (In-Browser Weights Native)';
  private state: AssistantEngineStatus['state'] = 'booting';
  private lastWakeAt: string | null = null;
  private latencySamples: number[] = [];

  private metrics: AssistantMetrics = {
    wakesEvaluated: 0,
    gatedZeroTokenCount: 0,
    coalescedEventCount: 0,
    weightsFastCalls: 0,
    weightsDeepCalls: 0,
    repliesPublished: 0,
    repliesDedupSuppressed: 0,
    repliesRefusedByGate: 0,
    intentCounts: {},
  };

  hydrateMetrics(saved?: Partial<AssistantMetrics>): void {
    if (!saved) return;
    this.metrics = {
      ...this.metrics,
      ...saved,
      intentCounts:
        saved.intentCounts && typeof saved.intentCounts === 'object'
          ? { ...saved.intentCounts }
          : { ...this.metrics.intentCounts },
    };
  }

  getMetrics(): AssistantMetrics {
    return {
      ...this.metrics,
      intentCounts: { ...this.metrics.intentCounts },
    };
  }

  recordTier0Gate(eventCount: number): void {
    this.metrics.gatedZeroTokenCount += eventCount;
  }

  recordCoalescedEvents(extraCount: number): void {
    if (extraCount <= 0) return;
    this.metrics.coalescedEventCount += extraCount;
  }

  recordReplyPublished(): void {
    this.metrics.repliesPublished += 1;
  }

  recordReplyDedupSuppressed(): void {
    this.metrics.repliesDedupSuppressed += 1;
  }

  private computeLatencyStats(): { avg: number | null; p95: number | null } {
    if (this.latencySamples.length === 0) return { avg: null, p95: null };
    const sorted = [...this.latencySamples].sort((a, b) => a - b);
    const sum = sorted.reduce((acc, n) => acc + n, 0);
    const avg = Math.round((sum / sorted.length) * 10) / 10;
    const p95Idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
    return { avg, p95: sorted[p95Idx] };
  }

  getStatus(): AssistantEngineStatus {
    const { avg, p95 } = this.computeLatencyStats();
    return {
      engineName: this.engineName,
      executionMode: 'verdant-assistant-only',
      state: this.state,
      lastWakeAt: this.lastWakeAt,
      averageLatencyMs: avg,
      p95LatencyMs: p95,
      metrics: this.getMetrics(),
    };
  }

  runWake(input: WakeExecutionInput): WakeExecutionResult {
    const out = runVerdantAssistant({
      triggerKind: input.triggerKind,
      triggerEvents: input.triggerEvents,
      recentEvents: input.recentEvents,
      telemetry: input.telemetry,
      deployment: input.deployment,
    });

    this.state = 'active';
    this.lastWakeAt = new Date().toISOString();
    this.latencySamples.push(out.latencyMs);
    if (this.latencySamples.length > MAX_LATENCY_SAMPLES) {
      this.latencySamples.shift();
    }

    if (input.triggerKind !== 'boot-self-check') {
      this.metrics.wakesEvaluated += 1;
      if (input.routingTier === 'weights-deep') {
        this.metrics.weightsDeepCalls += 1;
      } else {
        this.metrics.weightsFastCalls += 1;
      }
      this.metrics.intentCounts[out.intent] = (this.metrics.intentCounts[out.intent] ?? 0) + 1;
      if (out.admissionReceipt.verdict === 'refused') {
        this.metrics.repliesRefusedByGate += 1;
      }
    }

    return {
      engineUsed: 'verdant-assistant',
      routingTier: input.triggerKind === 'boot-self-check' ? 'tier0-gate' : input.routingTier,
      assistantIntent: out.intent,
      evidenceSources: out.evidenceSources,
      modelLabel:
        input.triggerKind === 'boot-self-check'
          ? 'Verdant Assistant · Boot Audit'
          : input.routingTier === 'weights-deep'
            ? 'Verdant Assistant · Deep Weights'
            : 'Verdant Assistant · Fast Weights',
      latencyMs: out.latencyMs,
      shouldReply: out.shouldReply,
      decisionSummary: out.decisionSummary,
      outputText: out.outputText,
      admissionReceipt: out.admissionReceipt,
    };
  }
}
