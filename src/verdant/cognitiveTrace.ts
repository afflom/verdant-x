/**
 * Live Cognitive Self-Instrumentation Trace Recorder
 *
 * Instruments every Verdant Assistant wake into an Ajv Draft 2020-12 validated
 * `verdant/cognitive-trace/1` record with stage-by-stage latency spans, real MiniSat
 * SAT/UNSAT verification outcomes, and diagnostic reasoning flags that feed the
 * verified self-enhancement loop.
 */

import type {
  CognitiveTraceRecord,
  CognitiveTraceStageSpan,
  WakeAdmissionReceipt,
} from '../types/container';
import { validateCognitiveTraceSchema } from './authoritativeValidators';

import { RUNTIME_PARAMS } from './runtimeConfig';
const MAX_TRACE_BUFFER = RUNTIME_PARAMS.maxTraceBuffer;

export interface BuildCognitiveTraceInput {
  primaryEventId: string;
  projectContextId: string;
  generatorId: string;
  epistemicMode: 'closed-world' | 'open-world';
  factsExtracted: number;
  aspectsActivated: string[];
  triggerText: string;
  awaitingWitness: boolean;
  admissionReceipt: WakeAdmissionReceipt;
  satCheck: {
    status: 'entailed' | 'unsat-conflict' | 'satisfiable' | 'not-applicable';
    solver: 'logic-solver/minisat';
    detail: string;
  };
  stageTimingsMs: {
    factExtractionMs: number;
    aspectRoutingMs: number;
    satVerificationMs: number;
    synthesisMs: number;
    admissionGateMs: number;
  };
  recordGlobally?: boolean;
}

class CognitiveTraceRegistry {
  private traces: CognitiveTraceRecord[] = [];
  private seq = 0;

  buildAndRecord(input: BuildCognitiveTraceInput): CognitiveTraceRecord {
    this.seq += 1;
    const traceId = `ct-${Date.now().toString(36)}-${this.seq.toString(36)}`;
    const at = new Date().toISOString();
    const lowerTrigger = input.triggerText.toLowerCase();

    const diagnosticFlags: string[] = [];

    if (input.satCheck.status === 'unsat-conflict') {
      diagnosticFlags.push('sat-unsat-conflict');
    }
    if (input.awaitingWitness) {
      diagnosticFlags.push('awaiting-witness-as5');
    }
    if (input.admissionReceipt.verdict === 'rewritten') {
      diagnosticFlags.push('admission-rewritten');
    } else if (input.admissionReceipt.verdict === 'refused') {
      diagnosticFlags.push('admission-refused');
    }
    if (
      input.generatorId === 'gen-evidence-formal' &&
      input.factsExtracted === 0 &&
      input.primaryEventId !== 'boot-self-check'
    ) {
      diagnosticFlags.push('zero-facts-on-formal-cue');
    }

    // Self-instrumentation probes for natural phrasing gaps outside compiled weights
    const hasNaturalClosedWorldCue =
      lowerTrigger.includes('strictly from the above') ||
      lowerTrigger.includes('solely from the above') ||
      lowerTrigger.includes('exclusively from the above');
    if (hasNaturalClosedWorldCue && input.epistemicMode !== 'closed-world') {
      diagnosticFlags.push('unindexed-closed-world-phrasing');
    }

    const hasNaturalSignerCue =
      lowerTrigger.includes('who can ratify') ||
      lowerTrigger.includes('co-approvers') ||
      lowerTrigger.includes('who may countersign');
    if (hasNaturalSignerCue && !input.aspectsActivated.includes('signer-actor-set')) {
      diagnosticFlags.push('unindexed-signer-cue');
    }

    const schemaAuditStart = performance.now();
    const spans: CognitiveTraceStageSpan[] = [
      {
        stage: 'fact-extraction',
        durationMs: Math.max(0, Math.round(input.stageTimingsMs.factExtractionMs * 100) / 100),
        status: input.factsExtracted > 0 || input.generatorId !== 'gen-evidence-formal' ? 'pass' : 'warn',
        metricSummary: `${input.factsExtracted} fact(s), mode=${input.epistemicMode}`,
        validatorUsed: 'studio-fact-graph',
      },
      {
        stage: 'aspect-routing',
        durationMs: Math.max(0, Math.round(input.stageTimingsMs.aspectRoutingMs * 100) / 100),
        status: diagnosticFlags.includes('unindexed-signer-cue') ? 'warn' : 'pass',
        metricSummary:
          input.aspectsActivated.length > 0
            ? input.aspectsActivated.join(', ')
            : 'default-coordinator',
        validatorUsed: 'whole-space-weights',
      },
      {
        stage: 'sat-verification',
        durationMs: Math.max(0, Math.round(input.stageTimingsMs.satVerificationMs * 100) / 100),
        status: input.satCheck.status === 'unsat-conflict' ? 'warn' : 'pass',
        metricSummary: input.satCheck.detail,
        validatorUsed: 'logic-solver/minisat',
      },
      {
        stage: 'generator-synthesis',
        durationMs: Math.max(0, Math.round(input.stageTimingsMs.synthesisMs * 100) / 100),
        status: input.awaitingWitness ? 'warn' : 'pass',
        metricSummary: `${input.generatorId}${input.awaitingWitness ? ' (awaiting witness)' : ''}`,
        validatorUsed: 'studio-generator-pipeline',
      },
      {
        stage: 'admission-gate',
        durationMs: Math.max(0, Math.round(input.stageTimingsMs.admissionGateMs * 100) / 100),
        status:
          input.admissionReceipt.verdict === 'admitted'
            ? 'pass'
            : input.admissionReceipt.verdict === 'rewritten'
              ? 'warn'
              : 'fail',
        metricSummary: `${input.admissionReceipt.verdict} (conf=${input.admissionReceipt.confidenceScore})`,
        validatorUsed: 'studio-4-facet-gate',
      },
      {
        stage: 'schema-audit',
        durationMs: 0,
        status: 'pass',
        metricSummary: 'pending ajv-2020',
        validatorUsed: 'ajv/draft-2020-12',
      },
    ];

    const draftTrace: CognitiveTraceRecord = {
      schema: 'verdant/cognitive-trace/1',
      traceId,
      at,
      primaryEventId: input.primaryEventId,
      projectContextId: input.projectContextId,
      generatorId: input.generatorId,
      epistemicMode: input.epistemicMode,
      factsExtracted: input.factsExtracted,
      aspectsActivated: [...input.aspectsActivated],
      confidenceScore: Math.min(1, Math.max(0, input.admissionReceipt.confidenceScore)),
      admissionVerdict: input.admissionReceipt.verdict,
      satCheck: { ...input.satCheck },
      schemaValid: true,
      spans,
      diagnosticFlags,
    };

    const ajvCheck = validateCognitiveTraceSchema(draftTrace);
    const schemaAuditMs = Math.max(0.01, Math.round((performance.now() - schemaAuditStart) * 100) / 100);
    draftTrace.schemaValid = ajvCheck.valid;
    spans[5] = {
      stage: 'schema-audit',
      durationMs: schemaAuditMs,
      status: ajvCheck.valid ? 'pass' : 'fail',
      metricSummary: ajvCheck.valid
        ? 'JSON Schema Draft 2020-12 PASS'
        : `FAIL: ${ajvCheck.errors.slice(0, 2).join('; ')}`,
      validatorUsed: 'ajv/draft-2020-12',
    };
    if (!ajvCheck.valid) {
      draftTrace.diagnosticFlags.push('schema-violation');
    }

    if (input.recordGlobally !== false) {
      this.traces.unshift(draftTrace);
      if (this.traces.length > MAX_TRACE_BUFFER) {
        this.traces.length = MAX_TRACE_BUFFER;
      }
    }

    return draftTrace;
  }

  getRecentTraces(limit = 20): CognitiveTraceRecord[] {
    return this.traces.slice(0, limit);
  }

  getTotalRecorded(): number {
    return this.seq;
  }
}

export const cognitiveTraceRegistry = new CognitiveTraceRegistry();
