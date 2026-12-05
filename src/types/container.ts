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
  source: 'container' | 'gate' | 'verdant' | 'verdant-assistant' | 'ipns' | 'webcrypto';
  wakeId?: string;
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

export interface WakeAdmissionReceipt {
  verdict: 'admitted' | 'rewritten' | 'refused';
  rewritten: boolean;
  manifestSha256: string;
  weightsSha256: string;
  receiptDigest: string;
  move: 'reply' | 'observe' | 'suppress-dedup' | 'hold-freeze';
  confidenceScore: number;
  facets: FacetGateVerdict[];
}

export interface WeightsFrameworkStatus {
  schema: string;
  caseSuiteSchema: string;
  executionMode: 'verdant-assistant-only';
  state: 'verified' | 'refused';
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
  facetCount: number;
  ruleCount: number;
  totalEvaluated: number;
  totalRewritten: number;
  totalRefused: number;
  verifiedAt: string;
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
  evidenceSources: string[];
  engineUsed: EngineMode;
  modelLabel: string;
  latencyMs: number;
  shouldReply: boolean;
  decisionSummary: string;
  outputText: string;
  publishedEventId: string | null;
  publishedSeq: number | null;
  publishStatus: 'skipped' | 'committed' | 'failed' | 'dedup-suppressed';
  admissionReceipt?: WakeAdmissionReceipt;
}

export interface SubsystemHealth {
  name: string;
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
}

export interface DeploymentInfo {
  appName: string;
  containerVersion: string;
  executionTopology: 'browser-client-only';
  enrollmentState: 'keyless-presence' | 'public-ipns-observer';
  verdantProtocolVersion: string;
  baseCommit: string;
  candidateCommit: string;
  subsetTreeHash: string;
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
  signal: 'low-confidence-domain' | 'facet-friction-guard' | 'otel-latency-calibration' | 'boot-baseline';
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
  workTracker: WorkTrackerSummary;
  selfRefinement: SelfRefinementSummary;
  presenceAuth: KeylessPresenceStatus;
  securityBoundary: SecurityBoundaryStatus;
  concurrency: ConcurrencyStatus;
  deployment: DeploymentInfo;
  assistant: AssistantEngineStatus;
  subsystems: SubsystemHealth[];
  telemetry: VerdantTelemetrySummary;
  threads: ThreadSummary[];
  recentEvents: ThreadEventSummary[];
  wakes: WakeRecord[];
  logs: ContainerLogLine[];
}
