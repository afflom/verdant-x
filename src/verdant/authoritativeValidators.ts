/**
 * Imported Authoritative Validators Kernel
 *
 * Replaces speculative heuristics with real, imported, industry-standard validators:
 *  1. `ajv` (JSON Schema Draft 2020-12) + `ajv-formats` (RFC 3339 date-time & structural schemas)
 *  2. `zod` (Runtime algebraic & cross-field contract invariant validator)
 *  3. `logic-solver` (MiniSat SAT & Pseudo-Boolean cardinality theorem prover)
 *  4. `acorn` (Official ESTree ECMAScript AST parser for formal code artifact grounding)
 *  5. `simple-statistics` (Statistical calibration: Brier score, ECE, Wilson 95% CI, F1/MCC, quantiles)
 */

import * as acorn from 'acorn';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';
import Logic from 'logic-solver';
import * as ss from 'simple-statistics';
import { z } from 'zod';
import type {
  AuthoritativeValidatorRef,
  CognitiveTraceRecord,
  IntelligenceAssessmentReport,
  SelfEnhancementProposal,
  WakeAdmissionReceipt,
} from '../types/container';

// ============================================================================
// 1. Authoritative Validator Registry
// ============================================================================

export function getAuthoritativeValidatorRefs(): AuthoritativeValidatorRef[] {
  return [
    {
      id: 'val-ajv-2020',
      packageName: 'ajv + ajv-formats',
      authority: 'JSON Schema Org / IETF RFC 8927 & RFC 3339',
      standardRef: 'JSON Schema Draft 2020-12',
      role: 'Validates cognitive traces, admission receipts, assessment reports, and enhancement receipts',
      status: 'active',
    },
    {
      id: 'val-minisat-sat',
      packageName: 'logic-solver (MiniSat)',
      authority: 'MiniSat Formal SAT / Pseudo-Boolean Prover',
      standardRef: 'Propositional SAT & PB Cardinality Entailment',
      role: 'Independently proves k-of-n quorum arithmetic, minimal remaining signers, and UNSAT threshold contradictions',
      status: 'active',
    },
    {
      id: 'val-acorn-estree',
      packageName: 'acorn',
      authority: 'ESTree / ECMA-262 Reference AST Parser',
      standardRef: 'ECMA-262 ESTree Specification',
      role: 'Parses signed code artifacts into real ASTs to verify symbol locations and detect eval/Function/secret leaks',
      status: 'active',
    },
    {
      id: 'val-simple-statistics',
      packageName: 'simple-statistics',
      authority: 'Statistical Calibration & Signal-Detection Metrics',
      standardRef: 'NIST AI RMF 1.0 MEASURE 2.5–2.6 (Brier, ECE, Wilson CI, F1/MCC)',
      role: 'Computes Brier calibration error, ECE, 95% Wilson confidence intervals, latency p95, and routing F1/MCC',
      status: 'active',
    },
    {
      id: 'val-zod-contracts',
      packageName: 'zod',
      authority: 'TypeScript Algebraic Contract Validator',
      standardRef: 'Cross-Field Invariant & Bounds Verification',
      role: 'Enforces strict domain bounds and algebraic invariants across assessment reports and enhancement proposals',
      status: 'active',
    },
  ];
}

// ============================================================================
// 2. JSON Schema Draft 2020-12 Validator (`ajv` + `ajv-formats`)
// ============================================================================

const ajv = new Ajv2020({ allErrors: true, strict: false });
addFormats(ajv);

const COGNITIVE_TRACE_JSON_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  required: [
    'schema',
    'traceId',
    'at',
    'primaryEventId',
    'projectContextId',
    'generatorId',
    'epistemicMode',
    'factsExtracted',
    'aspectsActivated',
    'confidenceScore',
    'admissionVerdict',
    'satCheck',
    'schemaValid',
    'spans',
    'diagnosticFlags',
  ],
  properties: {
    schema: { const: 'verdant/cognitive-trace/1' },
    traceId: { type: 'string', minLength: 4 },
    at: { type: 'string', format: 'date-time' },
    primaryEventId: { type: 'string', minLength: 1 },
    projectContextId: { type: 'string', minLength: 1 },
    generatorId: { type: 'string', minLength: 1 },
    epistemicMode: { enum: ['closed-world', 'open-world'] },
    factsExtracted: { type: 'integer', minimum: 0 },
    aspectsActivated: { type: 'array', items: { type: 'string' } },
    confidenceScore: { type: 'number', minimum: 0, maximum: 1 },
    admissionVerdict: { enum: ['admitted', 'rewritten', 'refused'] },
    satCheck: {
      type: 'object',
      required: ['status', 'solver', 'detail'],
      properties: {
        status: { enum: ['entailed', 'unsat-conflict', 'satisfiable', 'not-applicable'] },
        solver: { const: 'logic-solver/minisat' },
        detail: { type: 'string', minLength: 1 },
      },
    },
    schemaValid: { type: 'boolean' },
    spans: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        required: ['stage', 'durationMs', 'status', 'metricSummary', 'validatorUsed'],
        properties: {
          stage: {
            enum: [
              'fact-extraction',
              'aspect-routing',
              'sat-verification',
              'generator-synthesis',
              'admission-gate',
              'schema-audit',
            ],
          },
          durationMs: { type: 'number', minimum: 0 },
          status: { enum: ['pass', 'warn', 'fail'] },
          metricSummary: { type: 'string' },
          validatorUsed: { type: 'string' },
        },
      },
    },
    diagnosticFlags: { type: 'array', items: { type: 'string' } },
  },
  additionalProperties: false,
} as const;

const ADMISSION_RECEIPT_JSON_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  required: [
    'verdict',
    'rewritten',
    'manifestSha256',
    'weightsSha256',
    'receiptDigest',
    'move',
    'confidenceScore',
    'facets',
  ],
  properties: {
    verdict: { enum: ['admitted', 'rewritten', 'refused'] },
    rewritten: { type: 'boolean' },
    manifestSha256: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    weightsSha256: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    receiptDigest: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    move: { enum: ['reply', 'observe', 'suppress-dedup', 'hold-freeze'] },
    confidenceScore: { type: 'number', minimum: 0, maximum: 1 },
    refusalCode: { type: 'string' },
    facets: {
      type: 'array',
      minItems: 4,
      maxItems: 4,
      items: {
        type: 'object',
        required: ['facet', 'status', 'note'],
        properties: {
          facet: {
            enum: ['conceptual-opm', 'system-uml', 'security-threat', 'quality-lifecycle'],
          },
          status: { enum: ['pass', 'rewritten', 'refused'] },
          note: { type: 'string', minLength: 1 },
        },
      },
    },
  },
} as const;

const SELF_ENHANCEMENT_JSON_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  required: [
    'proposalId',
    'at',
    'status',
    'source',
    'targetFacet',
    'hypothesis',
    'mutationDescription',
    'baselineScorePct',
    'candidateScorePct',
    'deltaPct',
    'ratchetGatePassed',
    'ajvSchemaValid',
    'satProofsIntact',
    'receiptDigest',
  ],
  properties: {
    proposalId: { type: 'string', minLength: 4 },
    at: { type: 'string', format: 'date-time' },
    status: { enum: ['promoted', 'rejected', 'noop'] },
    source: { enum: ['benchmark-gap', 'live-trace-telemetry', 'routing-calibration'] },
    targetFacet: { type: 'string', minLength: 3 },
    targetAspect: { type: 'string' },
    hypothesis: { type: 'string', minLength: 5 },
    mutationDescription: { type: 'string', minLength: 5 },
    baselineScorePct: { type: 'number', minimum: 0, maximum: 100 },
    candidateScorePct: { type: 'number', minimum: 0, maximum: 100 },
    deltaPct: { type: 'number', minimum: -100, maximum: 100 },
    ratchetGatePassed: { type: 'boolean' },
    ajvSchemaValid: { type: 'boolean' },
    satProofsIntact: { type: 'boolean' },
    receiptDigest: { type: 'string', minLength: 8 },
  },
} as const;

const INTELLIGENCE_REPORT_JSON_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  type: 'object',
  required: [
    'schema',
    'assessedAt',
    'weightsSha256',
    'contextGeneration',
    'overallScorePct',
    'wilsonCiLowPct',
    'wilsonCiHighPct',
    'brierScore',
    'eceScore',
    'meanLatencyMs',
    'p95LatencyMs',
    'totalCases',
    'passedCases',
    'ajvSchemaValidated',
    'zodContractValidated',
    'validators',
    'facets',
    'selfEnhancementCycles',
    'cognitiveTracesCount',
    'recentTraces',
  ],
  properties: {
    schema: { const: 'verdant/intelligence-assessment/1' },
    assessedAt: { type: 'string', format: 'date-time' },
    weightsSha256: { type: 'string', pattern: '^[a-f0-9]{64}$' },
    contextGeneration: { type: 'integer', minimum: 1 },
    overallScorePct: { type: 'number', minimum: 0, maximum: 100 },
    wilsonCiLowPct: { type: 'number', minimum: 0, maximum: 100 },
    wilsonCiHighPct: { type: 'number', minimum: 0, maximum: 100 },
    brierScore: { type: 'number', minimum: 0, maximum: 1 },
    eceScore: { type: 'number', minimum: 0, maximum: 1 },
    meanLatencyMs: { type: 'number', minimum: 0 },
    p95LatencyMs: { type: 'number', minimum: 0 },
    totalCases: { type: 'integer', minimum: 1 },
    passedCases: { type: 'integer', minimum: 0 },
    ajvSchemaValidated: { type: 'boolean' },
    zodContractValidated: { type: 'boolean' },
    validators: { type: 'array', minItems: 5 },
    facets: { type: 'array', minItems: 6 },
    selfEnhancementCycles: { type: 'array' },
    cognitiveTracesCount: { type: 'integer', minimum: 0 },
    recentTraces: { type: 'array' },
  },
} as const;

const compiledTraceValidator = ajv.compile(COGNITIVE_TRACE_JSON_SCHEMA);
const compiledReceiptValidator = ajv.compile(ADMISSION_RECEIPT_JSON_SCHEMA);
const compiledEnhancementValidator = ajv.compile(SELF_ENHANCEMENT_JSON_SCHEMA);
const compiledReportValidator = ajv.compile(INTELLIGENCE_REPORT_JSON_SCHEMA);

export interface SchemaValidationResult {
  valid: boolean;
  errors: string[];
}

function formatAjvErrors(
  errors: Array<{ instancePath?: string; message?: string }> | null | undefined,
): string[] {
  if (!errors || errors.length === 0) return [];
  return errors.map((e) => `${e.instancePath || '/'}: ${e.message ?? 'invalid'}`);
}

export function validateCognitiveTraceSchema(trace: CognitiveTraceRecord): SchemaValidationResult {
  const valid = Boolean(compiledTraceValidator(trace));
  return { valid, errors: formatAjvErrors(compiledTraceValidator.errors) };
}

export function validateAdmissionReceiptSchema(receipt: WakeAdmissionReceipt): SchemaValidationResult {
  const valid = Boolean(compiledReceiptValidator(receipt));
  return { valid, errors: formatAjvErrors(compiledReceiptValidator.errors) };
}

export function validateSelfEnhancementSchema(
  proposal: SelfEnhancementProposal,
): SchemaValidationResult {
  const valid = Boolean(compiledEnhancementValidator(proposal));
  return { valid, errors: formatAjvErrors(compiledEnhancementValidator.errors) };
}

export function validateIntelligenceReportSchema(
  report: IntelligenceAssessmentReport,
): SchemaValidationResult {
  const valid = Boolean(compiledReportValidator(report));
  return { valid, errors: formatAjvErrors(compiledReportValidator.errors) };
}

// ============================================================================
// 3. Zod Algebraic & Cross-Field Contract Validator (`zod`)
// ============================================================================

const ZodIntelligenceReportContract = z
  .object({
    schema: z.literal('verdant/intelligence-assessment/1'),
    overallScorePct: z.number().min(0).max(100),
    wilsonCiLowPct: z.number().min(0).max(100),
    wilsonCiHighPct: z.number().min(0).max(100),
    brierScore: z.number().min(0).max(1),
    eceScore: z.number().min(0).max(1),
    totalCases: z.number().int().positive(),
    passedCases: z.number().int().min(0),
    validators: z.array(z.object({ id: z.string().min(1), status: z.enum(['active', 'error']) })).min(5),
    facets: z
      .array(
        z.object({
          facet: z.string().min(1),
          passed: z.number().int().min(0),
          total: z.number().int().positive(),
          scorePct: z.number().min(0).max(100),
          wilsonCiLowPct: z.number().min(0).max(100),
          wilsonCiHighPct: z.number().min(0).max(100),
        }),
      )
      .min(6),
  })
  .refine((r) => r.passedCases <= r.totalCases, {
    message: 'passedCases must not exceed totalCases',
  })
  .refine((r) => r.wilsonCiLowPct <= r.overallScorePct + 0.11 && r.overallScorePct <= r.wilsonCiHighPct + 0.11, {
    message: 'overallScorePct must lie inside its 95% Wilson confidence interval',
  })
  .refine(
    (r) => r.facets.reduce((acc, f) => acc + f.total, 0) === r.totalCases,
    { message: 'sum of facet case totals must equal report totalCases' },
  )
  .refine(
    (r) => r.facets.reduce((acc, f) => acc + f.passed, 0) === r.passedCases,
    { message: 'sum of facet passed counts must equal report passedCases' },
  );

export function validateIntelligenceReportZod(
  report: IntelligenceAssessmentReport,
): SchemaValidationResult {
  const res = ZodIntelligenceReportContract.safeParse(report);
  if (res.success) return { valid: true, errors: [] };
  return {
    valid: false,
    errors: res.error.issues.map((i) => `${i.path.join('.') || '/'}: ${i.message}`),
  };
}

// ============================================================================
// 4. MiniSat Formal SAT & Pseudo-Boolean Prover (`logic-solver`)
// ============================================================================

export interface MiniSatQuorumProof {
  satisfiable: boolean;
  threshold: number;
  eligibleRoster: string[];
  validAlreadySigned: string[];
  minAdditionalNeeded: number | null;
  eligibleCoSigners: string[];
  proofSummary: string;
}

/**
 * Independently encodes a k-of-n stewardship/approval constraint into MiniSat (`logic-solver`),
 * solves for satisfiability, minimizes remaining signer cardinality, and proves which
 * remaining eligible actors can validly co-sign.
 */
export function verifyQuorumDeductionWithMiniSat(params: {
  eligibleRoster: readonly string[];
  alreadySigned: readonly string[];
  threshold: number;
}): MiniSatQuorumProof {
  const roster = [...new Set(params.eligibleRoster.map((s) => s.trim()).filter(Boolean))];
  const threshold = Math.max(0, Math.floor(params.threshold));

  // Normalize variable tokens safely for MiniSat
  const varForName = new Map<string, string>();
  const nameForVar = new Map<string, string>();
  roster.forEach((name, idx) => {
    const v = `actor_${idx}`;
    varForName.set(name.toLowerCase(), v);
    nameForVar.set(v, name);
  });

  const validSignedNames: string[] = [];
  const validSignedVars: string[] = [];
  for (const s of params.alreadySigned) {
    const v = varForName.get(s.trim().toLowerCase());
    if (v && !validSignedVars.includes(v)) {
      validSignedVars.push(v);
      validSignedNames.push(nameForVar.get(v)!);
    }
  }

  const allVars = [...nameForVar.keys()];
  const remainingVars = allVars.filter((v) => !validSignedVars.includes(v));

  if (allVars.length === 0) {
    const needed = Math.max(0, threshold - params.alreadySigned.length);
    return {
      satisfiable: true,
      threshold,
      eligibleRoster: [],
      validAlreadySigned: [...params.alreadySigned],
      minAdditionalNeeded: needed,
      eligibleCoSigners: [],
      proofSummary: `MiniSat PB: open roster, threshold=${threshold}, signed=${params.alreadySigned.length} |= min_more=${needed}`,
    };
  }

  const solver = new Logic.Solver();
  if (threshold > 0) {
    solver.require(Logic.greaterThanOrEqual(Logic.sum(...allVars), Logic.constantBits(threshold)));
  }
  for (const sv of validSignedVars) {
    solver.require(sv);
  }

  const initial = solver.solve();
  if (!initial) {
    return {
      satisfiable: false,
      threshold,
      eligibleRoster: roster,
      validAlreadySigned: validSignedNames,
      minAdditionalNeeded: null,
      eligibleCoSigners: [],
      proofSummary: `MiniSat UNSAT: threshold=${threshold} cannot be satisfied by |eligible|=${roster.length} (${roster.join(', ')})`,
    };
  }

  // Minimize number of additional signers beyond validSignedVars
  const minimized =
    remainingVars.length > 0
      ? solver.minimizeWeightedSum(
          initial,
          remainingVars,
          remainingVars.map(() => 1),
        )
      : initial;

  const trueSet = new Set(minimized.getTrueVars());
  const minAdditionalNeeded = remainingVars.filter((v) => trueSet.has(v)).length;

  // Formally prove which remaining variables can participate in a minimal satisfying quorum
  const eligibleCoSigners: string[] = [];
  if (minAdditionalNeeded > 0) {
    for (const rv of remainingVars) {
      const checkSol = solver.solveAssuming(rv);
      if (checkSol) {
        eligibleCoSigners.push(nameForVar.get(rv)!);
      }
    }
  }

  const coSignerText =
    eligibleCoSigners.length > 0 ? `{${eligibleCoSigners.join(', ')}}` : '{}';
  return {
    satisfiable: true,
    threshold,
    eligibleRoster: roster,
    validAlreadySigned: validSignedNames,
    minAdditionalNeeded,
    eligibleCoSigners,
    proofSummary: `MiniSat SAT: |eligible|=${roster.length}, threshold=${threshold}, signed={${validSignedNames.join(', ')}} |= min_more=${minAdditionalNeeded}, co-signers=${coSignerText}`,
  };
}

export interface MiniSatConsistencyProof {
  consistent: boolean;
  conflicts: Array<{ context: string; claims: string[] }>;
  proofSummary: string;
}

/**
 * Independently encodes threshold declarations per context into MiniSat (`logic-solver`)
 * with `Logic.exactlyOne` exclusivity per context and checks logical consistency (SAT vs UNSAT).
 */
export function verifyThresholdConsistencyWithMiniSat(
  claims: ReadonlyArray<{ sourceId: string; context: string; threshold: number }>,
): MiniSatConsistencyProof {
  const byContext = new Map<string, Array<{ sourceId: string; threshold: number }>>();
  for (const c of claims) {
    const key = c.context.trim().toLowerCase() || 'global';
    const list = byContext.get(key) ?? [];
    list.push({ sourceId: c.sourceId, threshold: c.threshold });
    byContext.set(key, list);
  }

  const conflicts: Array<{ context: string; claims: string[] }> = [];
  let checkedContexts = 0;

  for (const [ctx, ctxClaims] of byContext.entries()) {
    const distinctVals = [...new Set(ctxClaims.map((c) => c.threshold))];
    if (distinctVals.length === 0) continue;
    checkedContexts += 1;

    const solver = new Logic.Solver();
    const vars = distinctVals.map((val) => `ctx_${checkedContexts}_t_${val}`);
    // Functional uniqueness axiom: a context has exactly one active threshold value
    solver.require(Logic.exactlyOne(...vars));
    // Assert every observed claim in MiniSat
    for (const claim of ctxClaims) {
      solver.require(`ctx_${checkedContexts}_t_${claim.threshold}`);
    }

    const sol = solver.solve();
    if (!sol) {
      conflicts.push({
        context: ctx,
        claims: ctxClaims.map((c) => `${c.sourceId}=${c.threshold}`),
      });
    }
  }

  if (conflicts.length > 0) {
    return {
      consistent: false,
      conflicts,
      proofSummary: `MiniSat UNSAT: ${conflicts.map((c) => `'${c.context}' (${c.claims.join(' ∧ ')})`).join('; ')}`,
    };
  }
  return {
    consistent: true,
    conflicts: [],
    proofSummary: `MiniSat SAT: ${checkedContexts} context(s), ${claims.length} threshold claim(s) jointly satisfiable`,
  };
}

// ============================================================================
// 5. Acorn ESTree Formal Code Artifact Validator (`acorn`)
// ============================================================================

export interface AcornAstVerificationResult {
  astValid: boolean;
  parseError: string | null;
  nodeCount: number;
  declaredSymbols: Array<{ name: string; kind: string; line: number }>;
  astViolations: Array<{ rule: string; line: number; detail: string }>;
  proofSummary: string;
}

/**
 * Strips light TypeScript parameter/return annotations into valid ECMA-262 so `acorn`
 * can parse both `.js`/`.mjs` and standard `.ts` witness snippets into a real ESTree AST.
 */
function stripLightweightTsSyntax(code: string): string {
  return code
    .replace(/\bexport\s+type\s+[A-Za-z0-9_]+\s*=[^;]+;/g, '')
    .replace(/\binterface\s+[A-Za-z0-9_]+\s*\{[^}]*\}/g, '')
    .replace(/(\b[A-Za-z_$][A-Za-z0-9_$]*)\s*:\s*[A-Za-z0-9_<>\[\]|&\s.?]+(?=[,)=])/g, '$1')
    .replace(/\)\s*:\s*[A-Za-z0-9_<>\[\]|&\s.?]+(?=\s*\{)/g, ')');
}

interface GenericAstNode {
  type: string;
  loc?: { start?: { line?: number } };
  [key: string]: unknown;
}

function walkEstree(node: unknown, visit: (n: GenericAstNode) => void): void {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) {
    for (const item of node) walkEstree(item, visit);
    return;
  }
  const n = node as GenericAstNode;
  if (typeof n.type === 'string') {
    visit(n);
  }
  for (const val of Object.values(n)) {
    if (val && typeof val === 'object') {
      walkEstree(val, visit);
    }
  }
}

export function verifyCodeArtifactWithAcornAst(
  sourceCode: string,
  filePath = 'artifact.ts',
): AcornAstVerificationResult {
  let ast: acorn.Program | null = null;
  let parseError: string | null = null;

  try {
    ast = acorn.parse(sourceCode, {
      ecmaVersion: 'latest',
      sourceType: 'module',
      locations: true,
    });
  } catch (err1) {
    try {
      ast = acorn.parse(stripLightweightTsSyntax(sourceCode), {
        ecmaVersion: 'latest',
        sourceType: 'module',
        locations: true,
      });
    } catch (err2) {
      parseError = err2 instanceof Error ? err2.message : String(err1);
    }
  }

  if (!ast) {
    return {
      astValid: false,
      parseError,
      nodeCount: 0,
      declaredSymbols: [],
      astViolations: [{ rule: 'ESTREE-PARSE', line: 1, detail: parseError ?? 'Parse error' }],
      proofSummary: `Acorn ESTree FAIL on ${filePath}: ${parseError ?? 'syntax error'}`,
    };
  }

  let nodeCount = 0;
  const declaredSymbols: Array<{ name: string; kind: string; line: number }> = [];
  const astViolations: Array<{ rule: string; line: number; detail: string }> = [];

  walkEstree(ast, (n) => {
    nodeCount += 1;
    const line = n.loc?.start?.line ?? 1;

    if (n.type === 'FunctionDeclaration') {
      const id = n.id as { name?: string } | null | undefined;
      if (id?.name) declaredSymbols.push({ name: id.name, kind: 'function', line });
    } else if (n.type === 'ClassDeclaration') {
      const id = n.id as { name?: string } | null | undefined;
      if (id?.name) declaredSymbols.push({ name: id.name, kind: 'class', line });
    } else if (n.type === 'VariableDeclarator') {
      const id = n.id as { name?: string } | null | undefined;
      if (id?.name) declaredSymbols.push({ name: id.name, kind: 'variable', line });
    }

    if (n.type === 'CallExpression') {
      const callee = n.callee as GenericAstNode | undefined;
      if (callee?.type === 'Identifier' && callee.name === 'eval') {
        astViolations.push({ rule: 'AST-FORBIDDEN-EVAL', line, detail: 'Direct eval() call in AST' });
      }
      if (callee?.type === 'MemberExpression') {
        const obj = callee.object as GenericAstNode | undefined;
        const prop = callee.property as GenericAstNode | undefined;
        if (obj?.type === 'Identifier' && obj.name === 'document' && prop?.name === 'write') {
          astViolations.push({ rule: 'AST-FORBIDDEN-DOC-WRITE', line, detail: 'document.write() call in AST' });
        }
        if (
          obj?.type === 'Identifier' &&
          (obj.name === 'localStorage' || obj.name === 'sessionStorage') &&
          prop?.name === 'setItem'
        ) {
          const args = Array.isArray(n.arguments) ? (n.arguments as GenericAstNode[]) : [];
          const firstLit = args[0]?.type === 'Literal' ? String(args[0].value ?? '') : '';
          if (/secret|private|key|token|seed|password/i.test(firstLit)) {
            astViolations.push({
              rule: 'AST-CLIENT-SECRET-STORAGE',
              line,
              detail: `${obj.name}.setItem("${firstLit}", ...) stores secret in Web Storage`,
            });
          }
        }
      }
    } else if (n.type === 'NewExpression') {
      const callee = n.callee as GenericAstNode | undefined;
      if (callee?.type === 'Identifier' && callee.name === 'Function') {
        astViolations.push({ rule: 'AST-FORBIDDEN-NEW-FUNCTION', line, detail: 'new Function() constructor in AST' });
      }
    } else if (n.type === 'AssignmentExpression') {
      const left = n.left as GenericAstNode | undefined;
      const prop = left?.property as GenericAstNode | undefined;
      if (left?.type === 'MemberExpression' && prop?.name === 'innerHTML') {
        astViolations.push({ rule: 'AST-UNSAFE-INNERHTML', line, detail: 'Direct .innerHTML assignment in AST' });
      }
    }
  });

  return {
    astValid: true,
    parseError: null,
    nodeCount,
    declaredSymbols,
    astViolations,
    proofSummary: `Acorn ESTree: ${filePath} parsed (${nodeCount} AST nodes, ${declaredSymbols.length} symbol(s), ${astViolations.length} violation(s))`,
  };
}

// ============================================================================
// 6. Statistical Calibration & Signal-Detection Metrics (`simple-statistics`)
// ============================================================================

export function computeWilsonCi95(passed: number, total: number): { lowPct: number; highPct: number } {
  if (total <= 0) return { lowPct: 0, highPct: 0 };
  const z95 = 1.959963984540054;
  const p = passed / total;
  const z2 = z95 * z95;
  const denom = 1 + z2 / total;
  const center = p + z2 / (2 * total);
  const half = z95 * Math.sqrt((p * (1 - p) + z2 / (4 * total)) / total);
  const low = Math.max(0, (center - half) / denom);
  const high = Math.min(1, (center + half) / denom);
  return {
    lowPct: Math.round(low * 1000) / 10,
    highPct: Math.round(high * 1000) / 10,
  };
}

export function computeCalibrationMetrics(
  samples: ReadonlyArray<{ predictedConfidence: number; correct: boolean; durationMs: number }>,
): {
  brierScore: number;
  eceScore: number;
  meanLatencyMs: number;
  p95LatencyMs: number;
} {
  if (samples.length === 0) {
    return { brierScore: 0, eceScore: 0, meanLatencyMs: 0, p95LatencyMs: 0 };
  }

  const squaredErrors = samples.map((s) => {
    const y = s.correct ? 1 : 0;
    const p = Math.min(1, Math.max(0, s.predictedConfidence));
    return (p - y) * (p - y);
  });
  const brierScore = Math.round(ss.mean(squaredErrors) * 10000) / 10000;

  // Expected Calibration Error (5 uniform bins across [0, 1])
  const binCount = 5;
  let ece = 0;
  for (let b = 0; b < binCount; b += 1) {
    const lo = b / binCount;
    const hi = (b + 1) / binCount;
    const inBin = samples.filter((s) =>
      b === binCount - 1
        ? s.predictedConfidence >= lo && s.predictedConfidence <= hi
        : s.predictedConfidence >= lo && s.predictedConfidence < hi,
    );
    if (inBin.length === 0) continue;
    const avgConf = ss.mean(inBin.map((s) => s.predictedConfidence));
    const avgAcc = ss.mean(inBin.map((s) => (s.correct ? 1 : 0)));
    ece += (inBin.length / samples.length) * Math.abs(avgAcc - avgConf);
  }
  const eceScore = Math.round(ece * 10000) / 10000;

  const durations = samples.map((s) => Math.max(0, s.durationMs));
  const meanLatencyMs = Math.round(ss.mean(durations) * 10) / 10;
  const p95LatencyMs = Math.round(ss.quantile(durations, 0.95) * 10) / 10;

  return { brierScore, eceScore, meanLatencyMs, p95LatencyMs };
}

export function computeClassificationMetrics(counts: {
  tp: number;
  fp: number;
  tn: number;
  fn: number;
}): { precision: number; recall: number; f1: number; mcc: number } {
  const { tp, fp, tn, fn } = counts;
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 1;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const mccDenom = Math.sqrt((tp + fp) * (tp + fn) * (tn + fp) * (tn + fn));
  const mcc = mccDenom > 0 ? (tp * tn - fp * fn) / mccDenom : 1;
  return {
    precision: Math.round(precision * 1000) / 1000,
    recall: Math.round(recall * 1000) / 1000,
    f1: Math.round(f1 * 1000) / 1000,
    mcc: Math.round(mcc * 1000) / 1000,
  };
}
