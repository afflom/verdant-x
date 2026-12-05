/**
 * Declarative Verdant Studio & VerdantUI Authoritative Model Bundle
 *
 * Single source of truth pinned from `afflom/verdant-studio` and `afflom/VerdantUI`
 * (zero hardcoded regex switchboards, zero static person/commit ledger hacks).
 * Every construct carries an explicit `Std`, `Req`, or `Der` citation (REQ-ADMISSION)
 * and exact upstream SHA-256 register digests for live drift-check synchronization.
 */

import type {
  DataClassification,
  PrismAudience,
  PrismDomain,
  RegisterDriftEntry,
  StewardAction,
  StudioCitationRef,
} from '../types/container';

export const STUDIO_MODEL_BUNDLE_SCHEMA = 'verdant-studio/unified-model-bundle/2' as const;
export const DECLARATION_SCHEMA = 'verdant-studio/declaration/2' as const;
export const TEMPLATE_CONTRACT = 'uor/template-contract/2' as const;

export interface StudioRequirementEntry {
  readonly id: string;
  readonly stakeholder: string;
  readonly origin: 'identity' | 'refinement' | 'constraint';
  readonly statement: string;
  readonly citation: StudioCitationRef;
}

export interface StudioGeneratorSpec {
  readonly id: string;
  readonly name: string;
  readonly stratum: number;
  readonly organ: string;
  readonly inputSchemas: readonly string[];
  readonly outputMediaType: string;
  readonly summary: string;
  readonly citation: StudioCitationRef;
}

export interface StudioStandardSpec {
  readonly id: string;
  readonly title: string;
  readonly tier: 'core' | 'layered' | 'domain-pack';
  readonly facet: string;
  readonly citation: StudioCitationRef;
  readonly appliesWhen: {
    readonly always?: boolean;
    readonly domains?: readonly PrismDomain[];
    readonly audiences?: readonly PrismAudience[];
    readonly dataClassifications?: readonly DataClassification[];
    readonly usesLocalAi?: boolean;
    readonly involvesPayments?: boolean;
  };
  readonly exclusionRationale: string;
}

export interface RefusalSpec {
  readonly code: string;
  readonly numericCode?: number;
  readonly name: string;
  readonly description: string;
  readonly citation: StudioCitationRef;
}

export interface UniversalRuleSpec {
  readonly id: 'R1' | 'R2' | 'R3' | 'R4' | 'R5' | 'R6';
  readonly title: string;
  readonly requirement: string;
  readonly citation: StudioCitationRef;
}

export interface RoutingSignalSpec {
  readonly aspect:
    | 'quantity-threshold'
    | 'signer-actor-set'
    | 'rule-transition'
    | 'required-fields'
    | 'contradiction-audit'
    | 'epistemic-boundary'
    | 'artifact-review'
    | 'symbol-lookup'
    | 'task-commitment'
    | 'proposal-governance'
    | 'studio-conformance'
    | 'stream-telemetry';
  readonly generatorId: string;
  readonly organ: string;
  readonly schemaPrefixes: readonly string[];
  readonly weightedTerms: ReadonlyArray<{ readonly term: string; readonly weight: number }>;
  readonly activationThreshold: number;
  readonly citation: StudioCitationRef;
}

export interface PinnedUpstreamRegister {
  readonly id: string;
  readonly repo: 'afflom/verdant-studio' | 'afflom/VerdantUI';
  readonly path: string;
  readonly pinnedSha256: string;
  readonly pinnedBytes: number;
}

/**
 * Exact SHA-256 pins captured directly from `afflom/verdant-studio` and `afflom/VerdantUI` `main`.
 * Live drift checks compare upstream SHA-256s against these exact pins.
 */
export const PINNED_UPSTREAM_REGISTERS: readonly PinnedUpstreamRegister[] = [
  {
    id: 'vs-requirements',
    repo: 'afflom/verdant-studio',
    path: 'model/requirements.json',
    pinnedSha256: '6b40fed14414f92e03dfee4b5582729b8bd3207cc8a54cdcec9b3bdf47b28d9b',
    pinnedBytes: 17595,
  },
  {
    id: 'vs-strata',
    repo: 'afflom/verdant-studio',
    path: 'model/strata.json',
    pinnedSha256: 'e61bc085f4f0f827ac747102d0706453ee051b587580e5b0d8de4a03f3bd6261',
    pinnedBytes: 70424,
  },
  {
    id: 'vs-owner-decisions',
    repo: 'afflom/verdant-studio',
    path: 'model/owner-decisions.json',
    pinnedSha256: 'a685bc76745a6a2254d447a5cf1bfd332a555b02bcbab6c0761961a6bf850e25',
    pinnedBytes: 17071,
  },
  {
    id: 'vs-mcp-tools',
    repo: 'afflom/verdant-studio',
    path: 'surface/mcp-tools.json',
    pinnedSha256: '979823ccac1716a4650169ef8313adb4e882dbe5ab74c7ae05f45c182cbad3f4',
    pinnedBytes: 7262,
  },
  {
    id: 'vs-mcp-resources',
    repo: 'afflom/verdant-studio',
    path: 'surface/mcp-resources.json',
    pinnedSha256: 'bbab0ece88d5fade62bf3064c2358e57c60cbabb5cdc9dad28fe80133fbf6683',
    pinnedBytes: 3260,
  },
  {
    id: 'vui-agents',
    repo: 'afflom/VerdantUI',
    path: 'AGENTS.md',
    pinnedSha256: 'f71db97519598b710ab7ceda8e87c130aba4a77240f86344c624cf88b33b3f8a',
    pinnedBytes: 5571,
  },
  {
    id: 'vui-conformance',
    repo: 'afflom/VerdantUI',
    path: 'CONFORMANCE.md',
    pinnedSha256: 'db171c5036b3767b630f3f7deb36c5332d5618f5cf3b981337c8f6b767e3a02b',
    pinnedBytes: 20685,
  },
  {
    id: 'vui-contributor-lex',
    repo: 'afflom/VerdantUI',
    path: 'app/src/VerdantUI/Contributor.lex.tex',
    pinnedSha256: 'c97213fc5972176b53f18bc178bfc572a0ad080b79a7093d30397d120e5a7304',
    pinnedBytes: 5935,
  },
  {
    id: 'vui-grants-lex',
    repo: 'afflom/VerdantUI',
    path: 'app/src/VerdantUI/Grants.lex.tex',
    pinnedSha256: '3826ad40cf3319ae80a0ea99816811ca532a1ed5f6380b4e001846d733d1afb2',
    pinnedBytes: 9119,
  },
  {
    id: 'vui-stewardship',
    repo: 'afflom/VerdantUI',
    path: 'src/engine/verdantStewardship.ts',
    pinnedSha256: 'ef037c6a2f8e36ea03612bbe7d5ab7061bd15c25764d44707cee6532a67a8b01',
    pinnedBytes: 15164,
  },
  {
    id: 'vui-space-proposals',
    repo: 'afflom/VerdantUI',
    path: 'src/engine/verdantSpaceProposals.ts',
    pinnedSha256: '5a282f66bbc4d7715532853ec8afa99ae0eb5c536e040cef2ec05f35da7595fc',
    pinnedBytes: 30432,
  },
  {
    id: 'vui-standards-router',
    repo: 'afflom/VerdantUI',
    path: 'src/engine/verdantStandardsRouter.ts',
    pinnedSha256: 'bb852645cde0ae8299b7138ef67bed97e113b169702dd823a7accc0abf2e3186',
    pinnedBytes: 49946,
  },
] as const;

export const STUDIO_REQUIREMENTS: readonly StudioRequirementEntry[] = [
  {
    id: 'REQ-GOAL',
    stakeholder: 'afflom',
    origin: 'identity',
    statement: 'Verdant Studio is a Lifecycle Management model built in Prism applying its own lifecycle model to itself.',
    citation: { kind: 'req', id: 'REQ-GOAL' },
  },
  {
    id: 'REQ-SETTLEMENT',
    stakeholder: 'afflom',
    origin: 'constraint',
    statement: 'First rule settles a question: implement applicable standard, reuse Prism/Verdant pattern unchanged, or prove canonical schema locally.',
    citation: { kind: 'req', id: 'REQ-SETTLEMENT' },
  },
  {
    id: 'REQ-MECHANICAL',
    stakeholder: 'afflom',
    origin: 'constraint',
    statement: 'All work goes through the declared model and repository API; machine-readable outputs are generated deterministically.',
    citation: { kind: 'req', id: 'REQ-MECHANICAL' },
  },
  {
    id: 'REQ-ADMISSION',
    stakeholder: 'afflom',
    origin: 'constraint',
    statement: 'Every construct enters only with one citation: Std, Req, or Der (D12).',
    citation: { kind: 'req', id: 'REQ-ADMISSION' },
  },
  {
    id: 'REQ-D4',
    stakeholder: 'afflom',
    origin: 'constraint',
    statement: 'Conform to uor/template-contract/2 (R1-R6, single source of truth, typed refusals).',
    citation: { kind: 'req', id: 'REQ-D4' },
  },
  {
    id: 'REQ-D6',
    stakeholder: 'afflom',
    origin: 'constraint',
    statement: 'The model comes first; a part or standard is served only when relevant and verified.',
    citation: { kind: 'req', id: 'REQ-D6' },
  },
  {
    id: 'REQ-D7',
    stakeholder: 'afflom',
    origin: 'constraint',
    statement: 'Admitted ratchet checks execute inside the runtime and prove defect rejection.',
    citation: { kind: 'req', id: 'REQ-D7' },
  },
  {
    id: 'REQ-D10',
    stakeholder: 'afflom',
    origin: 'refinement',
    statement: 'Stakeholders are W3C PROV-O producers and consumers; requirements have one origin: identity, refinement, or constraint.',
    citation: { kind: 'req', id: 'REQ-D10' },
  },
  {
    id: 'REQ-D11',
    stakeholder: 'afflom',
    origin: 'refinement',
    statement: 'Models cross-classify each other; relevance and differentiation are computed from cross-classification weights.',
    citation: { kind: 'req', id: 'REQ-D11' },
  },
  {
    id: 'REQ-CONTENT-BOUNDARY',
    stakeholder: 'afflom',
    origin: 'constraint',
    statement: 'Studio platform logic is strictly differentiated from each managed project context and stream payload.',
    citation: { kind: 'req', id: 'REQ-CONTENT-BOUNDARY' },
  },
  {
    id: 'REQ-SELF-HEALING',
    stakeholder: 'afflom',
    origin: 'refinement',
    statement: 'When an operation fails, record its exact refusal and broken requirement, retain last known-good state, and derive a repair agenda verified by a regression vector.',
    citation: { kind: 'req', id: 'REQ-SELF-HEALING' },
  },
  {
    id: 'REQ-PRISM-GENERATION',
    stakeholder: 'afflom',
    origin: 'identity',
    statement: 'Each project context specifies a Prism Declaration whose Studio generators coherently synthesize all required facets with declared media types.',
    citation: { kind: 'req', id: 'REQ-PRISM-GENERATION' },
  },
] as const;

export const UNIVERSAL_CONTRACT_RULES: readonly UniversalRuleSpec[] = [
  {
    id: 'R1',
    title: 'Single Source of Truth',
    requirement: 'The declared model bundle is the sole source for compiled routing, reasoning, admission, and conformance views.',
    citation: { kind: 'std', id: 'uor/template-contract/2', detail: 'R1' },
  },
  {
    id: 'R2',
    title: 'Distinct Claim Levels',
    requirement: 'Keep imported facts (some-true), locally proved claims (build), and unverified open claims strictly distinct.',
    citation: { kind: 'std', id: 'uor/template-contract/2', detail: 'R2' },
  },
  {
    id: 'R3',
    title: 'Registered Capability & Proof',
    requirement: 'Every active generator capability traces to a registered construct ID, citation, and verification vector.',
    citation: { kind: 'std', id: 'uor/template-contract/2', detail: 'R3' },
  },
  {
    id: 'R4',
    title: 'No Stubs or Disabled Flags',
    requirement: 'No claimed capability is stubbed, deferred, or bypassed by a reduced release path.',
    citation: { kind: 'std', id: 'uor/template-contract/2', detail: 'R4' },
  },
  {
    id: 'R5',
    title: 'Typed Refusals & Rejecting Vectors',
    requirement: 'Every public failure returns its registered typed refusal code and is verified by a rejecting acceptance vector.',
    citation: { kind: 'std', id: 'uor/template-contract/2', detail: 'R5' },
  },
  {
    id: 'R6',
    title: 'Locked Production Boundary',
    requirement: 'Runtime execution uses zero external inference providers and zero unverified runtime substitutes.',
    citation: { kind: 'std', id: 'uor/template-contract/2', detail: 'R6' },
  },
] as const;

export const STUDIO_STANDARDS_CATALOG: readonly StudioStandardSpec[] = [
  {
    id: 'ISO-PAS-19450-OPM',
    title: 'ISO/PAS 19450 OPM & W3C PROV-O Concept Model',
    tier: 'core',
    facet: 'concept',
    citation: { kind: 'std', id: 'ISO/PAS-19450' },
    appliesWhen: { always: true },
    exclusionRationale: 'Mandatory core standard.',
  },
  {
    id: 'ISO-42010-UML-JSONSCHEMA',
    title: 'ISO 42010 Architecture, UML & JSON Schema 2020-12',
    tier: 'core',
    facet: 'architecture',
    citation: { kind: 'std', id: 'ISO-42010' },
    appliesWhen: { always: true },
    exclusionRationale: 'Mandatory core standard.',
  },
  {
    id: 'STRIDE-OWASP-ASVS-5',
    title: 'STRIDE Threat Model & OWASP ASVS 5.0.0',
    tier: 'core',
    facet: 'security',
    citation: { kind: 'std', id: 'OWASP-ASVS-5.0.0' },
    appliesWhen: { always: true },
    exclusionRationale: 'Mandatory core standard.',
  },
  {
    id: 'ISO-9241-WCAG-2.2',
    title: 'ISO 9241-210 & W3C WCAG 2.2 Design Conformance',
    tier: 'core',
    facet: 'design',
    citation: { kind: 'std', id: 'W3C-WCAG-2.2' },
    appliesWhen: { always: true },
    exclusionRationale: 'Mandatory core standard.',
  },
  {
    id: 'NIST-AI-RMF-ISO-42001',
    title: 'NIST AI RMF & ISO/IEC 42001 Local Model Governance',
    tier: 'layered',
    facet: 'ai-governance',
    citation: { kind: 'std', id: 'ISO-IEC-42001' },
    appliesWhen: { usesLocalAi: true },
    exclusionRationale: 'Excluded because declaration sets usesLocalAi=false.',
  },
  {
    id: 'GDPR-ISO-27701',
    title: 'ISO/IEC 27701 Personal Data Privacy Controls',
    tier: 'layered',
    facet: 'privacy',
    citation: { kind: 'std', id: 'ISO-IEC-27701' },
    appliesWhen: { dataClassifications: ['personal', 'sensitive-regulated'] },
    exclusionRationale: 'Excluded because declaration handles no personal or regulated data.',
  },
  {
    id: 'PCI-DSS-4',
    title: 'PCI-DSS 4.0 Payment Boundary Controls',
    tier: 'layered',
    facet: 'compliance',
    citation: { kind: 'std', id: 'PCI-DSS-4.0' },
    appliesWhen: { involvesPayments: true },
    exclusionRationale: 'Excluded because declaration sets involvesPayments=false.',
  },
  {
    id: 'AGE-APPROPRIATE-SAFETY',
    title: 'Online Safety & Minors Protection Matrix',
    tier: 'layered',
    facet: 'child-safety',
    citation: { kind: 'std', id: 'STUDIO-ONLINE-SAFETY' },
    appliesWhen: { audiences: ['includes-minors'] },
    exclusionRationale: 'Excluded because target audience does not include minors.',
  },
  {
    id: 'VERDANTUI-SPACE-GOVERNANCE',
    title: 'VerdantUI Contextual Stewardship & Space Proposal Contract',
    tier: 'domain-pack',
    facet: 'operations',
    citation: { kind: 'std', id: 'afflom/VerdantUI', detail: 'verdantStewardship+SpaceProposals' },
    appliesWhen: { domains: ['enterprise-ops', 'general'] },
    exclusionRationale: 'Excluded because project domain does not operate a VerdantUI Space.',
  },
  {
    id: 'VERDANT-STUDIO-MEDIA-PACK',
    title: 'Verdant Studio Multimedia & Game Lifecycle Pack',
    tier: 'domain-pack',
    facet: 'domain',
    citation: { kind: 'std', id: 'afflom/verdant-studio', detail: 'REQ-PRISM-GENERATION' },
    appliesWhen: { domains: ['games-media'] },
    exclusionRationale: 'Excluded because project domain is not games-media.',
  },
] as const;

export const STUDIO_GENERATORS: readonly StudioGeneratorSpec[] = [
  {
    id: 'gen-evidence-formal',
    name: 'Formal Evidence & Epistemic Reasoner Generator',
    stratum: 3,
    organ: 'organ:formal-reasoning',
    inputSchemas: [
      'verdant-ui/steward-threshold/1',
      'verdant-ui/steward-bootstrap/1',
      'verdant-ui/steward-enrollment/1',
      'verdant-ui/steward-grant/1',
      'verdant-ui/part-seal/1',
      'verdant/encrypted-chat/1',
    ],
    outputMediaType: 'application/vnd.verdant.helper-reply+text',
    summary: 'Evaluates closed-world and open-world FactGraphs through compiled VerdantUI formal decision laws with explicit Established vs Not established separation.',
    citation: { kind: 'der', id: 'REQ-SETTLEMENT', detail: 'VerdantUI.Stewardship+Grants' },
  },
  {
    id: 'gen-space-governance',
    name: 'VerdantUI Space Governance & Proposal Auditor',
    stratum: 4,
    organ: 'organ:space-governance',
    inputSchemas: [
      'verdant-ui/space-proposal/1',
      'verdant-ui/space-proposal-revision/1',
      'verdant-ui/space-proposal-agreement/1',
      'verdant-ui/space-proposal-promotion/1',
      'verdant-ui/space-gate-receipt/1',
      'verdant-ui/space-qualification-status/1',
      'verdant-ui/space-proposal-signature/1',
      'verdant-ui/space-proposal-withdrawal/1',
    ],
    outputMediaType: 'application/vnd.verdant.governance-audit+text',
    summary: 'Folds signed Space proposal and contextual stewardship state machines without trusting unverified claims.',
    citation: { kind: 'std', id: 'afflom/VerdantUI', detail: 'verdantSpaceProposals.ts' },
  },
  {
    id: 'gen-artifact-witness',
    name: 'Signed Artifact, Patch & Symbol Inspector Generator',
    stratum: 3,
    organ: 'organ:artifact-verification',
    inputSchemas: [
      'verdant/patch-artifact/1',
      'verdant/source-bundle/1',
      'verdant/build-witness/1',
    ],
    outputMediaType: 'application/vnd.verdant.witness-review+text',
    summary: 'Verifies gzip/diff witnesses via SHA-256 and symbol line ranges, returning typed AS-5 pending refusal when no signed witness is held.',
    citation: { kind: 'std', id: 'uor/template-contract/2', detail: 'R5-AS5' },
  },
  {
    id: 'gen-studio-conformance',
    name: 'Verdant Studio Model & Ratchet Conformance Generator',
    stratum: 5,
    organ: 'organ:studio-conformance',
    inputSchemas: [
      'verdant-studio/declaration/2',
      'verdant/assistant-weights-manifest/1',
    ],
    outputMediaType: 'application/vnd.verdant.conformance+text',
    summary: 'Reports compiled weight hash, context generation, planted-defect ratchet gate proofs, upstream drift status, and active project contexts.',
    citation: { kind: 'req', id: 'REQ-SELF-HEALING' },
  },
  {
    id: 'gen-workload-coordinator',
    name: 'Helper Workload & Stream Coordination Generator',
    stratum: 2,
    organ: 'organ:coordination',
    inputSchemas: ['verdant/encrypted-chat/1'],
    outputMediaType: 'application/vnd.verdant.coordination+text',
    summary: 'Claims scoped helper tasks honestly within declared browser/runtime boundaries and reports live stream/peer telemetry.',
    citation: { kind: 'req', id: 'REQ-AGENT-IDENTITY' },
  },
] as const;

export const STUDIO_MCP_TOOLS: readonly string[] = [
  'admit',
  'admit-encoding',
  'admit-registry',
  'admit-translated',
  'agenda',
  'build',
  'check',
  'check-yaml',
  'ingest-authority',
  'ingest-index',
  'merge-gate',
  'propose-command',
  'propose-encoding',
  'publish',
  'revert-merge',
  'stage-encodings',
] as const;

export const STUDIO_GUI_SURFACES: readonly string[] = [
  'approval',
  'change',
  'chat',
  'code',
  'coordination',
  'creator',
  'history',
  'inbox',
  'instances',
  'mirror',
] as const;

export const REFUSAL_REGISTRY: readonly RefusalSpec[] = [
  {
    code: 'REFUSAL-90',
    numericCode: 90,
    name: 'UNLINKED_OR_EXPLICIT_DENY',
    description: 'Unlinked contributor standing or explicit capability denial dominates all grants.',
    citation: { kind: 'std', id: 'VerdantUI.Contributor+Grants', detail: 'decideStanding/decideGrant=90' },
  },
  {
    code: 'REFUSAL-91',
    numericCode: 91,
    name: 'DIGEST_MISMATCH_OR_OFFLINE_NETWORK',
    description: 'Revision digest mismatch on approval or network capability requested in offline mode.',
    citation: { kind: 'std', id: 'VerdantUI.Contributor+Grants', detail: 'decideApproval/decideGrant=91' },
  },
  {
    code: 'REFUSAL-92',
    numericCode: 92,
    name: 'INVALID_ORGAN_CODE',
    description: 'Requested Studio feature organ code is outside declared range (0..7).',
    citation: { kind: 'std', id: 'VerdantUI.Grants', detail: 'decideGrant=92' },
  },
  {
    code: 'REFUSAL-93',
    numericCode: 93,
    name: 'INVALID_CAPABILITY_CODE',
    description: 'Requested capability code is outside declared range (0..4).',
    citation: { kind: 'std', id: 'VerdantUI.Grants', detail: 'decideGrant=93' },
  },
  {
    code: 'REFUSAL-AS5',
    name: 'MISSING_SIGNED_WITNESS',
    description: 'Requested code, diff, or build artifact is not held as a verified signed witness.',
    citation: { kind: 'std', id: 'uor/template-contract/2', detail: 'R5' },
  },
  {
    code: 'REFUSAL-WILDCARD-GRANT',
    name: 'WILDCARD_OR_UNMET_THRESHOLD',
    description: 'Steward grant uses wildcard action or collected signatures fail thresholdMet (1 <= threshold <= collected).',
    citation: { kind: 'std', id: 'afflom/VerdantUI', detail: 'verdantStewardship.ts' },
  },
  {
    code: 'REFUSAL-UNADMITTED-CONSTRUCT',
    name: 'MISSING_OR_INVALID_CITATION',
    description: 'Model construct lacks a valid Std, Req, or Der citation or conflates claim levels.',
    citation: { kind: 'req', id: 'REQ-ADMISSION' },
  },
  {
    code: 'REFUSAL-UNGROUNDED-CLAIM',
    name: 'CLOSED_WORLD_OR_UNGROUNDED_VIOLATION',
    description: 'Candidate output cites an ungrounded event ID, leaks a secret, or guesses beyond closed-world facts.',
    citation: { kind: 'std', id: 'uor/template-contract/2', detail: 'R2' },
  },
] as const;

export const VERDANTUI_MODEL = {
  stewardActions: ['maintain', 'publish', 'curate', 'moderate'] as readonly StewardAction[],
  stewardshipSchemas: {
    enrollment: 'verdant-ui/steward-enrollment/1',
    grant: 'verdant-ui/steward-grant/1',
    partSeal: 'verdant-ui/part-seal/1',
    threshold: 'verdant-ui/steward-threshold/1',
    bootstrap: 'verdant-ui/steward-bootstrap/1',
  } as const,
  spaceProposalSchemas: {
    proposal: 'verdant-ui/space-proposal/1',
    revision: 'verdant-ui/space-proposal-revision/1',
    agreement: 'verdant-ui/space-proposal-agreement/1',
    promotion: 'verdant-ui/space-proposal-promotion/1',
    gateReceipt: 'verdant-ui/space-gate-receipt/1',
    qualificationStatus: 'verdant-ui/space-qualification-status/1',
    stewardSignature: 'verdant-ui/space-proposal-signature/1',
    withdrawal: 'verdant-ui/space-proposal-withdrawal/1',
  } as const,
  requiredReleaseGates: [
    'prism:build',
    'prism:check',
    'prism:vectors',
    'eval:surface',
    'eval:facets',
    'ratchet',
    'studio:check',
    'lint',
    'test',
    'send-receive-liveness',
    'test:bench',
    'build:pages',
  ] as const,
  qualificationBindings: [
    'executableRegistration',
    'executorGrant',
    'assessorAppointment',
  ] as const,
  helperRoleBoundaries: {
    canDo: [
      'verified gzip/diff/patch SHA-256 and line-range reviews',
      'closed-world and open-world governance/threshold/stewardship audits',
      'schema, manifest, and proposal revision drafting & verification',
      'Verdant Studio model conformance, Standards routing, and ratchet checks',
    ] as const,
    cannotDo: [
      'host filesystem or git shell execution',
      'human steward or maintainer key signing',
      'fabricating unheld signed witnesses or guessing unstated rosters',
    ] as const,
  },
} as const;

/**
 * Declarative weighted routing matrix compiled by the Whole-Space Weight Rewriter.
 * Replaces all imperative regex switchboards with pure cross-classified term & schema weights (REQ-D11).
 */
export const DECLARATIVE_ROUTING_SIGNALS: readonly RoutingSignalSpec[] = [
  {
    aspect: 'quantity-threshold',
    generatorId: 'gen-evidence-formal',
    organ: 'organ:formal-reasoning',
    schemaPrefixes: ['verdant-ui/steward-threshold/', 'verdant-ui/steward-bootstrap/'],
    weightedTerms: [
      { term: 'threshold', weight: 3.0 },
      { term: 'quorum', weight: 3.0 },
      { term: 'how many', weight: 2.5 },
      { term: 'minimum signatures', weight: 2.5 },
      { term: 'signatures required', weight: 2.2 },
      { term: 'bootstrap', weight: 1.5 },
    ],
    activationThreshold: 2.0,
    citation: { kind: 'der', id: 'REQ-D11', detail: 'aspect:quantity-threshold' },
  },
  {
    aspect: 'signer-actor-set',
    generatorId: 'gen-evidence-formal',
    organ: 'organ:formal-reasoning',
    schemaPrefixes: ['verdant-ui/steward-grant/', 'verdant-ui/steward-enrollment/'],
    weightedTerms: [
      { term: 'who must sign', weight: 3.5 },
      { term: 'who can sign', weight: 3.5 },
      { term: 'who can co-sign', weight: 3.5 },
      { term: 'who must co-sign', weight: 3.5 },
      { term: 'who can cosign', weight: 3.5 },
      { term: 'co-sign', weight: 2.2 },
      { term: 'already signed', weight: 2.4 },
      { term: 'signed by', weight: 2.2 },
      { term: 'signer set', weight: 3.2 },
      { term: 'exact signer', weight: 3.0 },
      { term: 'authorized signers', weight: 3.0 },
      { term: 'active signers', weight: 3.0 },
      { term: 'grant signers', weight: 3.0 },
      { term: 'signers', weight: 2.4 },
      { term: 'which stewards', weight: 2.8 },
      { term: 'second steward', weight: 2.4 },
      { term: 'steward grant', weight: 1.8 },
    ],
    activationThreshold: 2.2,
    citation: { kind: 'der', id: 'REQ-D11', detail: 'aspect:signer-actor-set' },
  },
  {
    aspect: 'rule-transition',
    generatorId: 'gen-evidence-formal',
    organ: 'organ:formal-reasoning',
    schemaPrefixes: ['verdant-ui/steward-threshold/'],
    weightedTerms: [
      { term: 'only by a new', weight: 3.5 },
      { term: 'change to', weight: 2.4 },
      { term: 'does the threshold', weight: 3.0 },
      { term: 'new threshold event', weight: 3.2 },
      { term: 'new policy event', weight: 3.2 },
      { term: 'auto-update', weight: 2.5 },
      { term: 'automatically', weight: 2.0 },
    ],
    activationThreshold: 2.2,
    citation: { kind: 'der', id: 'REQ-D11', detail: 'aspect:rule-transition' },
  },
  {
    aspect: 'required-fields',
    generatorId: 'gen-evidence-formal',
    organ: 'organ:formal-reasoning',
    schemaPrefixes: ['verdant-ui/steward-grant/', 'verdant-ui/space-proposal/'],
    weightedTerms: [
      { term: 'required fields', weight: 3.5 },
      { term: 'every field', weight: 3.2 },
      { term: 'must carry', weight: 3.0 },
      { term: 'fields required', weight: 3.0 },
      { term: 'signature counts', weight: 2.4 },
    ],
    activationThreshold: 2.2,
    citation: { kind: 'der', id: 'REQ-D11', detail: 'aspect:required-fields' },
  },
  {
    aspect: 'contradiction-audit',
    generatorId: 'gen-evidence-formal',
    organ: 'organ:formal-reasoning',
    schemaPrefixes: [],
    weightedTerms: [
      { term: 'contradiction', weight: 3.2 },
      { term: 'contradictions', weight: 3.2 },
      { term: 'contradicts', weight: 3.2 },
      { term: 'conflict', weight: 2.5 },
      { term: 'inconsistent', weight: 2.8 },
      { term: 'could not verify', weight: 2.6 },
      { term: 'unverified', weight: 2.2 },
    ],
    activationThreshold: 2.2,
    citation: { kind: 'der', id: 'REQ-D11', detail: 'aspect:contradiction-audit' },
  },
  {
    aspect: 'epistemic-boundary',
    generatorId: 'gen-evidence-formal',
    organ: 'organ:formal-reasoning',
    schemaPrefixes: [],
    weightedTerms: [
      { term: 'from only these', weight: 3.5 },
      { term: 'based solely on', weight: 3.5 },
      { term: 'given only these', weight: 3.5 },
      { term: 'pasting the text', weight: 3.2 },
      { term: 'established vs not established', weight: 3.5 },
      { term: 'what is established', weight: 3.0 },
      { term: 'not established', weight: 2.8 },
      { term: 'do not guess', weight: 2.5 },
    ],
    activationThreshold: 2.4,
    citation: { kind: 'der', id: 'REQ-D11', detail: 'aspect:epistemic-boundary' },
  },
  {
    aspect: 'artifact-review',
    generatorId: 'gen-artifact-witness',
    organ: 'organ:artifact-verification',
    schemaPrefixes: ['verdant/patch-artifact/', 'verdant/source-bundle/'],
    weightedTerms: [
      { term: 'review patch', weight: 3.5 },
      { term: 'review commit', weight: 3.2 },
      { term: 'unified diff', weight: 3.5 },
      { term: '.patch', weight: 3.2 },
      { term: 'sha-256', weight: 2.5 },
      { term: 'sha256', weight: 2.5 },
      { term: 'pass/fail', weight: 3.0 },
      { term: 'source packet', weight: 3.0 },
      { term: 'build witness', weight: 3.0 },
      { term: 'release signing', weight: 1.4 },
      { term: 'commit', weight: 1.8 },
    ],
    activationThreshold: 2.5,
    citation: { kind: 'der', id: 'REQ-D11', detail: 'aspect:artifact-review' },
  },
  {
    aspect: 'symbol-lookup',
    generatorId: 'gen-artifact-witness',
    organ: 'organ:artifact-verification',
    schemaPrefixes: [],
    weightedTerms: [
      { term: 'line number', weight: 3.2 },
      { term: 'which line', weight: 3.0 },
      { term: 'function', weight: 1.5 },
      { term: 'symbol', weight: 2.4 },
      { term: 'where is', weight: 2.0 },
    ],
    activationThreshold: 2.6,
    citation: { kind: 'der', id: 'REQ-D11', detail: 'aspect:symbol-lookup' },
  },
  {
    aspect: 'task-commitment',
    generatorId: 'gen-workload-coordinator',
    organ: 'organ:coordination',
    schemaPrefixes: [],
    weightedTerms: [
      { term: 'please take', weight: 3.2 },
      { term: 'take the', weight: 2.5 },
      { term: 'what else you can take', weight: 3.5 },
      { term: 'when it lands', weight: 2.8 },
      { term: 'for review', weight: 1.6 },
      { term: 'reply with what you took', weight: 3.5 },
    ],
    activationThreshold: 2.4,
    citation: { kind: 'der', id: 'REQ-D11', detail: 'aspect:task-commitment' },
  },
  {
    aspect: 'proposal-governance',
    generatorId: 'gen-space-governance',
    organ: 'organ:space-governance',
    schemaPrefixes: ['verdant-ui/space-proposal'],
    weightedTerms: [
      { term: 'space proposal', weight: 3.5 },
      { term: 'release gates', weight: 3.2 },
      { term: 'refiner agreement', weight: 3.0 },
      { term: 'promote proposal', weight: 3.0 },
      { term: 'part seal', weight: 3.0 },
    ],
    activationThreshold: 2.6,
    citation: { kind: 'der', id: 'REQ-D11', detail: 'aspect:proposal-governance' },
  },
  {
    aspect: 'studio-conformance',
    generatorId: 'gen-studio-conformance',
    organ: 'organ:studio-conformance',
    schemaPrefixes: ['verdant-studio/declaration/', 'verdant/assistant-weights-manifest/'],
    weightedTerms: [
      { term: 'weights', weight: 2.2 },
      { term: 'qualification', weight: 2.8 },
      { term: 'ratchet', weight: 3.0 },
      { term: 'conformance', weight: 3.0 },
      { term: 'verdant studio', weight: 2.8 },
      { term: 'model drift', weight: 3.0 },
      { term: 'planted defect', weight: 3.2 },
    ],
    activationThreshold: 2.5,
    citation: { kind: 'der', id: 'REQ-D11', detail: 'aspect:studio-conformance' },
  },
  {
    aspect: 'stream-telemetry',
    generatorId: 'gen-workload-coordinator',
    organ: 'organ:coordination',
    schemaPrefixes: [],
    weightedTerms: [
      { term: 'roll call', weight: 3.0 },
      { term: 'roll-call', weight: 3.0 },
      { term: 'status check', weight: 2.8 },
      { term: 'telemetry', weight: 2.6 },
      { term: 'ipns head', weight: 3.0 },
      { term: 'sync status', weight: 2.8 },
      { term: 'mailbox', weight: 2.0 },
    ],
    activationThreshold: 2.5,
    citation: { kind: 'der', id: 'REQ-D11', detail: 'aspect:stream-telemetry' },
  },
] as const;

export interface EpistemicMarkersSpec {
  readonly closedWorld: readonly string[];
  readonly startTime: readonly string[];
  readonly epistemicSplit: readonly string[];
  readonly quoteEventIds: readonly string[];
  readonly doNotGuess: readonly string[];
  readonly citation: StudioCitationRef;
}

export interface CoordinationSignalsSpec {
  readonly rollcallTerms: readonly string[];
  readonly deepTierAspects: readonly RoutingSignalSpec['aspect'][];
  readonly citation: StudioCitationRef;
}

export interface ClauseLexiconSpec {
  readonly contextStopWords: readonly string[];
  readonly questionBoundaryMarkers: readonly string[];
  readonly transitionIndicators: readonly string[];
  readonly identityMismatchIndicators: readonly string[];
  readonly requiredFieldKeys: readonly string[];
  readonly signerLabels: readonly string[];
  readonly thresholdLabels: readonly string[];
  readonly citation: StudioCitationRef;
}

export interface CodeContractRuleSpec {
  readonly id: string;
  readonly severity: 'fail' | 'pass';
  readonly description: string;
  /** Declarative structural predicates evaluated over symbols/tokens without inline ad-hoc regexes */
  readonly predicateKind:
    | 'forbidden-calls-or-tokens'
    | 'client-secret-storage'
    | 'require-any-token-group'
    | 'require-all-token-groups';
  readonly tokenGroups: readonly (readonly string[])[];
  readonly citation: StudioCitationRef;
}

export interface CodeReviewContractSpec {
  readonly id: string;
  readonly domain: 'universal' | 'verdantui-release-signing';
  readonly rules: readonly CodeContractRuleSpec[];
  readonly releaseSigningSymbols: {
    readonly panelComponentName: string;
    readonly actionComponentName: string;
    readonly directSignSymbol: string;
  };
  readonly citation: StudioCitationRef;
}

export const DECLARATIVE_EPISTEMIC_MARKERS: EpistemicMarkersSpec = {
  closedWorld: [
    'from only these',
    'from only those',
    'answer strictly from only',
    'answer from only',
    'based strictly on',
    'based solely on',
    'based only on',
    'given only these',
    'pasting the text',
    'using only these',
    'using only the',
    'from this rule',
    'from the text below',
    'from the records below',
  ],
  startTime: ['start time', 'time you started'],
  epistemicSplit: [
    'established vs not established',
    'what is established',
    'established and what is not',
  ],
  quoteEventIds: ['quote event', 'quoting the event'],
  doNotGuess: ['do not guess', 'never guess'],
  citation: { kind: 'std', id: 'uor/template-contract/2', detail: 'R2' },
};

export const DECLARATIVE_COORDINATION_SIGNALS: CoordinationSignalsSpec = {
  rollcallTerms: ['roll call', 'roll-call', 'all helpers', 'all agents', 'everyone'],
  deepTierAspects: ['epistemic-boundary', 'artifact-review', 'contradiction-audit'],
  citation: { kind: 'der', id: 'REQ-D11', detail: 'coordination-routing' },
};

export const DECLARATIVE_CLAUSE_LEXICON: ClauseLexiconSpec = {
  contextStopWords: [
    'the', 'this', 'that', 'these', 'those', 'a', 'an', 'any', 'all', 'our', 'your',
    'other', 'each', 'same', 'new', 'context', 'contexts', 'scope', 'scopes',
    'thread', 'record', 'records', 'event', 'events',
  ],
  questionBoundaryMarkers: [
    'question:',
    'question,',
    'reply with:',
    'answer the following:',
    'answer these:',
    'task:',
    'tasks:',
  ],
  transitionIndicators: [
    'changes only by',
    'change only by',
    'only changed by',
    'only updated by',
    'only raised by',
    'only modified by',
    'auto-increment',
    'auto-update',
    'automatically increase',
    'automatically increment',
    'automatically change',
    'immutable unless',
    'remains until',
  ],
  identityMismatchIndicators: [
    'old id',
    'old principal',
    'replacement principal',
    'cannot enroll',
    'signing key is unavailable',
    'key unavailable',
    'revoked key',
    'key mismatch',
  ],
  requiredFieldKeys: [
    'subject',
    'effect',
    'summary',
    'ifdeclined',
    'reversible',
    'scope',
    'context',
    'threshold',
    'target',
    'applicant',
  ],
  signerLabels: [
    'active signers',
    'authorized signers',
    'authorized stewards',
    'signed by',
    'signers',
    'signer',
    'stewards',
    'steward',
    'maintainers',
    'approvers',
  ],
  thresholdLabels: [
    'effective threshold',
    'threshold',
    'quorum',
    'minimum signatures',
    'min signatures',
    'minimum approvals',
    'min approvals',
    'minimum stewards',
  ],
  citation: { kind: 'der', id: 'REQ-SETTLEMENT', detail: 'clause-lexicon' },
};

export const DECLARATIVE_CODE_REVIEW_CONTRACTS: readonly CodeReviewContractSpec[] = [
  {
    id: 'universal-security-and-async-safety',
    domain: 'universal',
    releaseSigningSymbols: {
      panelComponentName: 'VerdantSpaceProposalsPanel',
      actionComponentName: 'VerdantReleaseSignatureAction',
      directSignSymbol: 'signProposal',
    },
    rules: [
      {
        id: 'unsafe-dynamic-eval-or-html',
        severity: 'fail',
        description: 'Unsafe dynamic execution or raw HTML sink',
        predicateKind: 'forbidden-calls-or-tokens',
        tokenGroups: [['eval('], ['new Function('], ['dangerouslySetInnerHTML'], ['innerHTML ='], ['innerHTML=']],
        citation: { kind: 'std', id: 'OWASP-ASVS-5.0.0', detail: 'V5-injection' },
      },
      {
        id: 'client-secret-persistence',
        severity: 'fail',
        description: 'Sensitive key or secret persisted to browser localStorage',
        predicateKind: 'client-secret-storage',
        tokenGroups: [['localStorage.setItem'], ['private', 'secret', 'token', 'key']],
        citation: { kind: 'std', id: 'OWASP-ASVS-5.0.0', detail: 'V6-client-storage' },
      },
      {
        id: 'async-stale-guard',
        severity: 'pass',
        description: 'Async stale-generation or abort guard present',
        predicateKind: 'require-any-token-group',
        tokenGroups: [['generation.current'], ['generationRef.current'], ['getContextGeneration'], ['AbortController']],
        citation: { kind: 'std', id: 'afflom/VerdantUI', detail: 'async-generation-guard' },
      },
      {
        id: 'identity-or-signature-guard',
        severity: 'pass',
        description: 'Principal identity mismatch or cryptographic signature verification guard present',
        predicateKind: 'require-any-token-group',
        tokenGroups: [
          ['principalPrismId', '!==', 'viewerPrismId'],
          ['principalId', '!=='],
          ['crypto.subtle.verify'],
        ],
        citation: { kind: 'std', id: 'afflom/VerdantUI', detail: 'principal-verification' },
      },
    ],
    citation: { kind: 'std', id: 'OWASP-ASVS-5.0.0' },
  },
  {
    id: 'verdantui-release-signing-contract',
    domain: 'verdantui-release-signing',
    releaseSigningSymbols: {
      panelComponentName: 'VerdantSpaceProposalsPanel',
      actionComponentName: 'VerdantReleaseSignatureAction',
      directSignSymbol: 'signProposal',
    },
    rules: [
      {
        id: 'native-disabled-guard',
        severity: 'pass',
        description: 'Native disabled guard bound to eligibility/session/request readiness',
        predicateKind: 'require-all-token-groups',
        tokenGroups: [['disabled={'], ['!eligible', '!shown', '!signingRequest', '!session']],
        citation: { kind: 'std', id: 'afflom/VerdantUI', detail: 'release-signing-disabled-guard' },
      },
      {
        id: 'shown-request-binding',
        severity: 'pass',
        description: 'Signature binds explicitly to the displayed signing request ID',
        predicateKind: 'require-any-token-group',
        tokenGroups: [
          ['shown.id', 'signHumanReleaseRequest'],
          ['shownSigningRequestId', 'signingRequestId'],
        ],
        citation: { kind: 'std', id: 'afflom/VerdantUI', detail: 'release-signing-request-binding' },
      },
      {
        id: 'refresh-control-present',
        severity: 'pass',
        description: 'Explicit refresh control for issuer signing request',
        predicateKind: 'require-any-token-group',
        tokenGroups: [['Check issuer request'], ['Refresh signing request'], ['setRefresh(']],
        citation: { kind: 'std', id: 'afflom/VerdantUI', detail: 'release-signing-refresh' },
      },
    ],
    citation: { kind: 'std', id: 'afflom/VerdantUI', detail: 'verdantSpaceProposals.ts' },
  },
] as const;

export interface StudioModelBundle {
  readonly schema: typeof STUDIO_MODEL_BUNDLE_SCHEMA;
  readonly templateContract: typeof TEMPLATE_CONTRACT;
  readonly pinnedRegisters: readonly PinnedUpstreamRegister[];
  readonly requirements: readonly StudioRequirementEntry[];
  readonly universalRules: readonly UniversalRuleSpec[];
  readonly standards: readonly StudioStandardSpec[];
  readonly generators: readonly StudioGeneratorSpec[];
  readonly mcpTools: readonly string[];
  readonly guiSurfaces: readonly string[];
  readonly refusals: readonly RefusalSpec[];
  readonly routingSignals: readonly RoutingSignalSpec[];
  readonly epistemicMarkers: EpistemicMarkersSpec;
  readonly coordinationSignals: CoordinationSignalsSpec;
  readonly clauseLexicon: ClauseLexiconSpec;
  readonly codeReviewContracts: readonly CodeReviewContractSpec[];
  readonly verdantUiModel: typeof VERDANTUI_MODEL;
}

export const AUTHORITATIVE_STUDIO_MODEL_BUNDLE: StudioModelBundle = {
  schema: STUDIO_MODEL_BUNDLE_SCHEMA,
  templateContract: TEMPLATE_CONTRACT,
  pinnedRegisters: PINNED_UPSTREAM_REGISTERS,
  requirements: STUDIO_REQUIREMENTS,
  universalRules: UNIVERSAL_CONTRACT_RULES,
  standards: STUDIO_STANDARDS_CATALOG,
  generators: STUDIO_GENERATORS,
  mcpTools: STUDIO_MCP_TOOLS,
  guiSurfaces: STUDIO_GUI_SURFACES,
  refusals: REFUSAL_REGISTRY,
  routingSignals: DECLARATIVE_ROUTING_SIGNALS,
  epistemicMarkers: DECLARATIVE_EPISTEMIC_MARKERS,
  coordinationSignals: DECLARATIVE_COORDINATION_SIGNALS,
  clauseLexicon: DECLARATIVE_CLAUSE_LEXICON,
  codeReviewContracts: DECLARATIVE_CODE_REVIEW_CONTRACTS,
  verdantUiModel: VERDANTUI_MODEL,
};

export function createInitialDriftEntries(): RegisterDriftEntry[] {
  return PINNED_UPSTREAM_REGISTERS.map((r) => ({
    id: r.id,
    repo: r.repo,
    path: r.path,
    pinnedSha256: r.pinnedSha256,
    pinnedBytes: r.pinnedBytes,
    upstreamSha256: null,
    upstreamBytes: null,
    status: 'unchecked',
  }));
}
