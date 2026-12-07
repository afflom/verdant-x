export type EngineMode = 'verdant-assistant' | 'zero-token-gate';

export type RoutingTier = 'tier0-gate' | 'weights-fast' | 'weights-deep';

export type ContainerPhase =
  | 'boot'
  | 'listening'
  | 'polling'
  | 'coalescing'
  | 'waking'
  | 'synthesizing'
  | 'publishing'
  | 'idle';

export interface AssistantMetrics {
  wakesEvaluated: number;
  gatedZeroTokenCount: number;
  coalescedEventCount: number;
  weightsFastCalls: number;
  weightsDeepCalls: number;
  repliesPublished: number;
  repliesDedupSuppressed: number;
  repliesRefusedByGate: number;
  intentCounts: Record<string, number>;
}

export interface AssistantEngineStatus {
  engineName: string;
  executionMode: 'verdant-assistant-only';
  state: 'active' | 'booting';
  lastWakeAt: string | null;
  averageLatencyMs: number | null;
  p95LatencyMs: number | null;
  metrics: AssistantMetrics;
}

export interface ContainerLogLine {
  id: string;
  at: string;
  level: 'info' | 'gate' | 'wake' | 'assistant' | 'publish' | 'warn' | 'error';
  source: 'container' | 'gate' | 'verdant' | 'verdant-assistant' | 'ipns' | 'webcrypto' | 'studio';
  wakeId?: string;
  projectContextId?: string;
  message: string;
  detail?: string;
}

export type FacetGateName =
  | 'conceptual-opm'
  | 'system-uml'
  | 'security-threat'
  | 'quality-lifecycle';

export interface FacetGateVerdict {
  facet: FacetGateName;
  status: 'pass' | 'rewritten' | 'refused';
  note: string;
}

export interface StudioCitationRef {
  kind: 'std' | 'req' | 'der';
  id: string;
  detail?: string;
}

export interface WakeAdmissionReceipt {
  verdict: 'admitted' | 'rewritten' | 'refused';
  rewritten: boolean;
  manifestSha256: string;
  weightsSha256: string;
  receiptDigest: string;
  move: 'reply' | 'observe' | 'suppress-dedup' | 'hold-freeze';
  confidenceScore: number;
  refusalCode?: string;
  facets: FacetGateVerdict[];
}

export interface PlantedDefectResult {
  id: string;
  ruleId: string;
  title: string;
  defectInjected: string;
  expectedRefusal: string;
  observedRefusal: string;
  caught: boolean;
  durationMs: number;
}

export interface RegisterDriftEntry {
  id: string;
  repo: 'afflom/verdant-studio' | 'afflom/VerdantUI';
  path: string;
  pinnedSha256: string;
  pinnedBytes: number;
  upstreamSha256: string | null;
  upstreamBytes: number | null;
  status: 'in-sync' | 'drifted' | 'unreachable' | 'unchecked';
}

export interface ModelDriftReport {
  checkedAt: string | null;
  checking: boolean;
  overallStatus: 'unchecked' | 'in-sync' | 'drifted' | 'error';
  inSyncCount: number;
  driftedCount: number;
  unreachableCount: number;
  entries: RegisterDriftEntry[];
  errorMessage?: string | null;
}

export interface SelfHealingRecord {
  id: string;
  at: string;
  operation: string;
  refusalCode: string;
  brokenRequirement: string;
  repairAgenda: string;
  status: 'recovered' | 'open';
}

export interface WeightsFrameworkStatus {
  schema: string;
  caseSuiteSchema: string;
  executionMode: 'verdant-assistant-only';
  state: 'verified' | 'refused';
  modelBundleSha256: string;
  manifestSha256: string;
  weightsSha256: string;
  caseSetSha256: string;
  readbackSha256: string;
  webCryptoVerified: boolean;
  contextGeneration: number;
  qualificationState: 'matched' | 'pending' | 'refused';
  behaviorReceiptVerified: boolean;
  rewriteCount: number;
  passedCases: number;
  totalCases: number;
  ratchetPassed: number;
  ratchetTotal: number;
  plantedDefects: PlantedDefectResult[];
  facetCount: number;
  ruleCount: number;
  synchronizedConsumers: string[];
  totalEvaluated: number;
  totalRewritten: number;
  totalRefused: number;
  verifiedAt: string;
  selfHealingLog: SelfHealingRecord[];
}

export type PrismDomain =
  | 'general'
  | 'finance'
  | 'health'
  | 'education'
  | 'games-media'
  | 'enterprise-ops';

export type PrismAudience = 'personal' | 'team' | 'public-adults' | 'includes-minors';

export type DataClassification = 'none' | 'operational' | 'personal' | 'sensitive-regulated';

export type PrismLodRank = 0 | 1 | 2 | 3;

export type PrismLodLabel =
  | 'Lod0CoarseProxy'
  | 'Lod1MediumDetail'
  | 'Lod2HighDetail'
  | 'Lod3LosslessSource';

export type StewardAction = 'maintain' | 'publish' | 'curate' | 'moderate';

export interface FoldedStewardContext {
  context: string;
  threshold: number | null;
  thresholdSourceId: string | null;
  thresholdProvenance: 'direct' | 'secondary' | 'undeclared';
  bootstrapEventIds: string[];
  activeSigners: string[];
  enrollments: Array<{ eventId: string; applicant: string; work: string }>;
  grants: Array<{ eventId: string; subject: string; actions: StewardAction[]; grantedBy: string[] }>;
  sealed: boolean;
  conflicts: string[];
}

export interface FoldedSpaceProposal {
  proposalId: string;
  title: string;
  context: string;
  latestRevision: number;
  latestDigest: string | null;
  refinerAgreements: number;
  promoted: boolean;
  gateReceipts: string[];
  stewardSignatures: string[];
  withdrawn: boolean;
  lastEventId: string;
}

export interface RoutedStandardSummary {
  id: string;
  title: string;
  tier: 'core' | 'layered' | 'domain-pack';
  facet: string;
  applicable: boolean;
  reason: string;
  citation: StudioCitationRef;
}

export interface StudioGeneratorRun {
  runId: string;
  at: string;
  wakeId: string;
  triggerEventId: string;
  generatorId: string;
  epistemicMode: 'closed-world' | 'open-world';
  factsExtracted: number;
  verdict: 'admitted' | 'rewritten' | 'refused' | 'observed';
  latencyMs: number;
  citations: StudioCitationRef[];
  summary: string;
}

export interface ProjectStudioContext {
  projectId: string;
  slug: string;
  name: string;
  origin: 'seeded' | 'discovered' | 'operator-created';
  declarationSchema: 'verdant-studio/declaration/2';
  purpose: string;
  domain: PrismDomain;
  audience: PrismAudience;
  dataClassification: DataClassification;
  usesLocalAi: boolean;
  involvesPayments: boolean;
  assuranceLevel: 'L1' | 'L2' | 'L3';
  boundThreadIds: string[];
  boundKeywords: string[];
  activeOrgans: string[];
  routedStandards: RoutedStandardSummary[];
  excludedStandards: RoutedStandardSummary[];
  lodRank: PrismLodRank;
  lodLabel: PrismLodLabel;
  qaPasses: number;
  weightSliceSha256: string;
  foldedStewardship: FoldedStewardContext[];
  foldedProposals: FoldedSpaceProposal[];
  streamMetrics: {
    inboundEvents: number;
    routedWakes: number;
    admittedOutputs: number;
    refusedOutputs: number;
    publishedReplies: number;
    lastStreamAt: string | null;
  };
  recentRuns: StudioGeneratorRun[];
  createdAt: string;
  updatedAt: string;
}

export interface WakeRecord {
  wakeId: string;
  startedAt: string;
  completedAt: string;
  triggerKind: 'boot-self-check' | 'verdant-notification' | 'push-inbox';
  threadId: string | null;
  threadName: string | null;
  triggerEventId: string | null;
  coalescedCount: number;
  senderPeer: string | null;
  triggerPreview: string;
  routingTier: RoutingTier;
  gateReason: string;
  assistantIntent: string | null;
  projectContextId: string | null;
  projectContextName: string | null;
  generatorId: string | null;
  epistemicMode: 'closed-world' | 'open-world' | null;
  factsExtracted: number;
  citations: StudioCitationRef[];
  evidenceSources: string[];
  engineUsed: EngineMode;
  modelLabel: string;
  latencyMs: number;
  shouldReply: boolean;
  decisionSummary: string;
  outputText: string;
  publishedEventId: string | null;
  publishedSeq: number | null;
  publishStatus: 'skipped' | 'publishing' | 'committed' | 'failed' | 'dedup-suppressed';
  admissionReceipt?: WakeAdmissionReceipt;
  cognitiveTrace?: CognitiveTraceRecord;
}

export interface SubsystemHealth {
  name: string;
  domain: 'runtime' | 'verdant' | 'assistant';
  status: 'online' | 'degraded' | 'offline';
  mode: string;
  endpoint: string;
  detail: string;
}

export interface TelemetryPoint {
  at: string;
  durationMs: number;
  tool: string;
  ok: boolean;
}

export interface VerdantTelemetrySummary {
  serviceName: string;
  serviceVersion: string;
  instanceId: string;
  operationsTotal: number;
  refusalsTotal: number;
  spansCount: number;
  recentSpans: TelemetryPoint[];
  p50LatencyMs: number;
  p95LatencyMs: number;
  outboxTotal: number;
  outboxPending: number;
  outboxSealed: number;
  ipnsHeadSeq: number;
  ipnsHeadEnvelopeId: string;
  ipnsHeadDigest: string;
  ipnsHeadIssuedAt: string | null;
  pushBoundPeers: string[];
  pushChannelActive: boolean;
  cachedIpnsParts: number;
  telemetryCacheHits: number;
  telemetryCacheMisses: number;
  backfillRecoveries: number;
}

export interface DeploymentInfo {
  appName: string;
  containerVersion: string;
  executionTopology: 'browser-client-only';
  enrollmentState: 'keyless-presence' | 'public-ipns-observer';
  verdantProtocolVersion: string;
  runtimeEngine: string;
  storageBackend: string;
  originUrl: string;
  startedAt: string;
  uptimeSec: number;
  identityPrismId: string;
  identityLabel: string;
  identityMailbox: string;
  identityKeyFingerprint: string;
  browserSessionFingerprint: string;
}

export interface ThreadSummary {
  id: string;
  title: string;
  mlsEpoch: number;
  memberCount: number;
  eventCount: number;
  lastEventAt: string | null;
  projectContextId?: string;
}

export interface ThreadEventSummary {
  id: string;
  threadId: string;
  threadTitle: string;
  at: string;
  senderPrismId: string;
  senderLabel: string;
  senderKind: string;
  kind: string;
  body: string;
  schema: string | null;
  isSelf: boolean;
  data?: Record<string, unknown> | null;
}

export interface AutomationHealth {
  pollCadenceLabel: 'active-15s' | 'quiet-30s' | 'idle-45s';
  pollIntervalMs: number;
  coalesceWindowMs: number;
  replyCooldownSec: number;
  snapshotVersion: number;
  activeTabs: number;
  leaderTab: boolean;
}

export interface ContainerStabilityMetrics {
  eventLoopLagMs: number;
  heapUsedMb: number | null;
  storageUsedKb: number | null;
  cachedIpnsParts: number;
  recoveredErrors: number;
  lastWatchdogAt: string | null;
  publicHeadSyncedAt: string | null;
}

export type WorkItemStatus =
  | 'queued'
  | 'in-progress'
  | 'awaiting-witness'
  | 'completed'
  | 'superseded';

export interface WorkItem {
  id: string;
  threadId: string;
  threadTitle: string;
  sourceEventId: string;
  assignedBy: string;
  title: string;
  capabilities: string[];
  subjectRefs: string[];
  status: WorkItemStatus;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
  fulfillmentWakeId: string | null;
  witnessSha256: string | null;
  outcomeSummary: string;
}

export interface WorkTrackerSummary {
  total: number;
  active: number;
  awaitingWitness: number;
  completed: number;
  completionRatePct: number;
  items: WorkItem[];
}

export interface RefinementCycleRecord {
  cycleId: string;
  at: string;
  signal: 'low-confidence-domain' | 'facet-friction-guard' | 'otel-latency-calibration' | 'boot-baseline' | 'context-mutation' | 'drift-sync';
  triggerMetric: string;
  mutationSummary: string;
  mutationDigest: string;
  status: 'promoted' | 'rolled-back' | 'calibrated' | 'noop';
  previousWeightsSha256: string;
  nextWeightsSha256: string;
  contextGeneration: number;
  qualificationState: 'matched' | 'pending' | 'refused';
}

export interface SelfRefinementSummary {
  cyclesRun: number;
  promotedRewrites: number;
  rolledBackRewrites: number;
  adaptiveCalibrations: number;
  qualityScorePct: number;
  calibratedCoalesceMs: number;
  lastRefinedAt: string | null;
  recentCycles: RefinementCycleRecord[];
}

export interface KeylessPresenceStatus {
  mode: 'keyless-presence';
  presenceId: string;
  proofDigest: string;
  observedHeadSeq: number;
  attestationCount: number;
  establishedAt: string;
  lastAttestedAt: string;
  persistedSecretKeys: 0;
}

export interface SecurityBoundaryStatus {
  deploymentProfile: 'static-github-pages-safe';
  keylessAuth: true;
  privateKeysHeld: 0;
  persistedSecrets: 0;
  humanOperatorExposed: false;
  redactionActive: true;
  redactedItemsCount: number;
  ephemeralNonExtractableVerify: true;
}

export type ConcurrencyRole = 'leader' | 'standby';

export interface ConcurrencyStatus {
  instanceId: string;
  role: ConcurrencyRole;
  leaderId: string;
  fencingToken: number;
  lockMechanism: 'web-locks' | 'lease-heartbeat' | 'single-instance';
  activeBrowserTabs: number;
  stateRevision: number;
  slotOffsetMs: number;
  failoversHandled: number;
  syncedStandbyFrames: number;
  crossBrowserYields: number;
  lastHeartbeatAt: string | null;
}

export interface TransportCommSnapshot {
  mode: 'server-secret-bridge' | 'browser-autonomous-ipns';
  serverBridgeAvailable: boolean;
  serverSecretsConfigured: boolean;
  activePrismId: string;
  activeMailbox: string;
  activeHpkePublicKey: string;
  canPublish: boolean;
  canDecrypt: boolean;
  publishedCount: number;
  decryptedCount: number;
  encryptedUnreadableCount: number;
  lastPublishedEnvelopeId: string | null;
  lastPublishedSeq: number;
  lastPublishedAt: string | null;
  profileAnnouncedAt: string | null;
}

export interface PublicPeerEntry {
  prismId: string;
  label: string;
  kind: 'human' | 'agent';
  ipnsMailbox: string;
  hpkePublicKey: string;
  updatedAt: string | null;
}

export interface PeerSyncSummary {
  prismId: string;
  label: string;
  ipnsMailbox: string;
  active: boolean;
  lastHeadSeq: number;
  lastSeenAt: string | null;
  eventCount: number;
}

export interface WitnessSummary {
  witnessId: string;
  kind: 'source-bundle' | 'unified-diff' | 'ranged-excerpt';
  senderLabel: string;
  at: string;
  subjectRef: string;
  computedSha256: string;
  sha256Verified: boolean;
  fileCount: number;
  verdict: 'PASS' | 'FAIL' | 'INCOMPLETE';
  verdictSummary: string;
}

export interface DeliveryActivityNote {
  id: string;
  label: string;
  detail: string;
  actor: string;
  at: string | null;
  statusTone: 'positive' | 'attention' | 'neutral';
}

export type ProjectLifecycleStage =
  | 'Context Sync & Monitoring'
  | 'Active Review & Analysis'
  | 'Proposal Qualification & Gates'
  | 'Steward Signing & Readiness'
  | 'Promoted & Ready to Deploy';

export interface ProjectDeliveryRollup {
  projectId: string;
  projectName: string;
  slug: string;
  originLabel: string;
  teamGoal: string;
  lifecycleStage: ProjectLifecycleStage;
  stageIndex: 1 | 2 | 3 | 4 | 5;
  completionPct: number;
  completionBasis: string;
  completedItems: DeliveryActivityNote[];
  inProgressItems: DeliveryActivityNote[];
  nextSteps: string[];
  linkedProposalsCount: number;
  promotedProposalsCount: number;
  verifiedWitnessCount: number;
  passingWitnessCount: number;
  routedStandardsCount: number;
  activeCollaborators: string[];
  stewardshipSummary: string;
  lastActivityAt: string | null;
}

export type ReleaseProposalStage =
  | 'draft'
  | 'review-and-gates'
  | 'steward-signing'
  | 'promoted-deployed';

export interface ReleaseRollupItem {
  id: string;
  title: string;
  projectId: string;
  projectName: string;
  kind: 'space-proposal' | 'release-candidate' | 'project-release-track';
  stage: ReleaseProposalStage;
  stageLabel: string;
  revisionLabel: string;
  agreementsCount: number;
  signaturesCount: number;
  requiredThreshold: number | null;
  witnessVerdict: 'PASS' | 'FAIL' | 'INCOMPLETE' | 'PENDING';
  gateReadinessLabel: string;
  nextAction: string;
  lastEventId: string | null;
}

export interface TeamMissionOverview {
  helperLabel: string;
  helperRoleSummary: string;
  headlineStatus: string;
  canDo: string[];
  cannotDo: string[];
  requiredReleaseGates: string[];
  deploymentTarget: string;
  activeTeamPeers: string[];
  syncedPeersCount: number;
  totalPeersCount: number;
  totalProjects: number;
  totalCompletedWork: number;
  totalInProgressWork: number;
  totalAwaitingWitness: number;
  activeProposalsCount: number;
  promotedReleasesCount: number;
  overallDeliveryPct: number;
}

export interface ContainerSnapshot {
  generatedAt: string;
  snapshotVersion: number;
  phase: ContainerPhase;
  lastPollAt: string | null;
  nextPollAt: string | null;
  pollCycleCount: number;
  peersTracked: number;
  autonomousReplyEnabled: boolean;
  automation: AutomationHealth;
  stability: ContainerStabilityMetrics;
  weightsFramework: WeightsFrameworkStatus;
  modelDrift: ModelDriftReport;
  projectContexts: ProjectStudioContext[];
  deliveryOverview: TeamMissionOverview;
  projectRollups: ProjectDeliveryRollup[];
  releasePipeline: ReleaseRollupItem[];
  peers: PeerSyncSummary[];
  workTracker: WorkTrackerSummary;
  selfRefinement: SelfRefinementSummary;
  verifiedWitnesses: WitnessSummary[];
  presenceAuth: KeylessPresenceStatus;
  securityBoundary: SecurityBoundaryStatus;
  concurrency: ConcurrencyStatus;
  transportComm: TransportCommSnapshot;
  deployment: DeploymentInfo;
  assistant: AssistantEngineStatus;
  subsystems: SubsystemHealth[];
  telemetry: VerdantTelemetrySummary;
  threads: ThreadSummary[];
  recentEvents: ThreadEventSummary[];
  wakes: WakeRecord[];
  logs: ContainerLogLine[];
}

export type HelperApprovalStatus =
  | 'provisioning'
  | 'pending-approval'
  | 'linked'
  | 'revoked'
  | 'join-failed';

export interface JoinedSpaceSummary {
  spaceId: string;
  name: string;
  threadIds: string[];
  joinedAt: string;
}

export interface JoinedThreadSummary {
  id: string;
  title: string;
  spaceId: string | null;
  mlsEpoch: number;
  participantCount: number;
  eventCount: number;
  lastEventAt: string | null;
}

export interface HelperProfileMetrics {
  ipnsHeadSeq: number;
  publishedCount: number;
  decryptedCount: number;
  pollCycleCount: number;
  /** What the running poll cycle is doing ('idle' between cycles). */
  pollStage: string;
  lastPollAt: string | null;
  nextPollAt: string | null;
  cachedIpnsParts: number;
}

export interface HelperProfileSnapshot {
  profileId: string;
  label: string;
  prismId: string;
  ipnsMailbox: string;
  hpkePublicKey: string;
  sandboxDbName: string;
  createdAt: string;
  approvalStatus: HelperApprovalStatus;
  approvalNote: string;
  inviteId: string;
  ownerPrismId: string;
  ownerIpnsMailbox: string;
  scopes: string[];
  joinRequestId: string | null;
  joinRequestSentAt: string | null;
  joinDropIpnsName: string;
  authorizationGrantId: string | null;
  authorizedAt: string | null;
  revokedAt: string | null;
  revocationReason: string | null;
  joinedSpaces: JoinedSpaceSummary[];
  joinedThreads: JoinedThreadSummary[];
  projectContexts: ProjectStudioContext[];
  deliveryOverview: TeamMissionOverview;
  projectRollups: ProjectDeliveryRollup[];
  releasePipeline: ReleaseRollupItem[];
  peers: PeerSyncSummary[];
  workTracker: WorkTrackerSummary;
  verifiedWitnesses: WitnessSummary[];
  wakes: WakeRecord[];
  recentEvents: ThreadEventSummary[];
  recentCognitiveTraces: CognitiveTraceRecord[];
  logs: ContainerLogLine[];
  metrics: HelperProfileMetrics;
}

export type IntelligenceFacetId =
  | 'deductive-sat'
  | 'epistemic-calibration'
  | 'contradiction-consistency'
  | 'symbolic-artifact-ast'
  | 'selective-attention-routing'
  | 'structural-contract-schema';

export interface AuthoritativeValidatorRef {
  id: string;
  packageName: string;
  authority: string;
  standardRef: string;
  role: string;
  status: 'active' | 'error';
}

export interface CognitiveTraceStageSpan {
  stage:
    | 'fact-extraction'
    | 'aspect-routing'
    | 'sat-verification'
    | 'generator-synthesis'
    | 'admission-gate'
    | 'schema-audit';
  durationMs: number;
  status: 'pass' | 'warn' | 'fail';
  metricSummary: string;
  validatorUsed: string;
}

export interface CognitiveTraceRecord {
  schema: 'verdant/cognitive-trace/1';
  traceId: string;
  at: string;
  primaryEventId: string;
  projectContextId: string;
  generatorId: string;
  epistemicMode: 'closed-world' | 'open-world';
  factsExtracted: number;
  aspectsActivated: string[];
  confidenceScore: number;
  admissionVerdict: 'admitted' | 'rewritten' | 'refused';
  satCheck: {
    status: 'entailed' | 'unsat-conflict' | 'satisfiable' | 'not-applicable';
    solver: 'logic-solver/minisat';
    detail: string;
  };
  schemaValid: boolean;
  spans: CognitiveTraceStageSpan[];
  diagnosticFlags: string[];
}

export interface IntelligenceCaseResult {
  caseId: string;
  facet: IntelligenceFacetId;
  title: string;
  expectedProperty: string;
  observedSummary: string;
  passed: boolean;
  validatorEngine: string;
  formalProof: string;
  predictedConfidence: number;
  durationMs: number;
}

export interface IntelligenceFacetScore {
  facet: IntelligenceFacetId;
  label: string;
  standardRef: string;
  validatorEngine: string;
  passed: number;
  total: number;
  scorePct: number;
  wilsonCiLowPct: number;
  wilsonCiHighPct: number;
  precision?: number;
  recall?: number;
  f1?: number;
  mcc?: number;
  cases: IntelligenceCaseResult[];
}

export interface SelfEnhancementProposal {
  proposalId: string;
  at: string;
  status: 'promoted' | 'rejected' | 'noop';
  source: 'benchmark-gap' | 'live-trace-telemetry' | 'routing-calibration';
  targetFacet: IntelligenceFacetId;
  targetAspect?: string;
  hypothesis: string;
  mutationDescription: string;
  baselineScorePct: number;
  candidateScorePct: number;
  deltaPct: number;
  ratchetGatePassed: boolean;
  ajvSchemaValid: boolean;
  satProofsIntact: boolean;
  receiptDigest: string;
}

export interface IntelligenceAssessmentReport {
  schema: 'verdant/intelligence-assessment/1';
  assessedAt: string;
  weightsSha256: string;
  contextGeneration: number;
  overallScorePct: number;
  wilsonCiLowPct: number;
  wilsonCiHighPct: number;
  brierScore: number;
  eceScore: number;
  meanLatencyMs: number;
  p95LatencyMs: number;
  totalCases: number;
  passedCases: number;
  ajvSchemaValidated: boolean;
  zodContractValidated: boolean;
  validators: AuthoritativeValidatorRef[];
  facets: IntelligenceFacetScore[];
  selfEnhancementCycles: SelfEnhancementProposal[];
  cognitiveTracesCount: number;
  recentTraces: CognitiveTraceRecord[];
}

export interface MultiProfileAppSnapshot {
  generatedAt: string;
  snapshotVersion: number;
  weightsFramework: WeightsFrameworkStatus;
  modelDrift: ModelDriftReport;
  intelligenceAssessment: IntelligenceAssessmentReport;
  profiles: HelperProfileSnapshot[];
}


