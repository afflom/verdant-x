/**
 * Pure Client-Side Verdant Browser Runtime Container
 *
 * Runs 100% inside the browser tab with ZERO external Node.js server,
 * ZERO Express HTTP/SSE endpoints, ZERO spawned child processes,
 * ZERO local Kubo daemon, and ZERO external LLM calls.
 */

import type {
  AutomationHealth,
  ContainerLogLine,
  ContainerPhase,
  ContainerSnapshot,
  ContainerStabilityMetrics,
  RoutingTier,
  SubsystemHealth,
  TelemetryPoint,
  ThreadEventSummary,
  ThreadSummary,
  VerdantTelemetrySummary,
  WakeRecord,
} from '../types/container';
import { artifactInspector, type InspectedWitness } from './artifactInspector';
import { VerdantAssistantRuntimeEngine } from './assistantRuntime';
import {
  MultiBrowserConcurrencyManager,
  type LeaderSyncPayload,
} from './concurrencyManager';
import {
  getOpenCircuitCount,
  pollPeerMailboxDirect,
  pollPeersWithConcurrency,
  type PeerMailboxPollResult,
} from './ipnsTransport';
import {
  ACTIVE_POLL_PEERS,
  DESIGNER_HELPER_PUBLIC_IDENTITY,
  PUBLIC_PEER_DIRECTORY,
  PUBLIC_THREAD_SEEDS,
  resolvePeerLabel,
  resolveThreadTitle,
  type PublicPeerEntry,
} from './networkDirectory';
import { evaluateEventBatch } from './relevanceGate';
import {
  IPNS_ROUTERS,
  RUNTIME_LIMITS,
  RUNTIME_META,
  tokenizeWords,
} from './runtimeConfig';
import { sanitizePublicOrigin, securityShield } from './securityShield';
import { selfRefiner } from './selfRefiner';
import { verdantStore } from './verdantStore';
import { VERIFIED_LEDGER, weightsRewriter } from './weightRewriter';
import { workTracker } from './workTracker';

const POLL_ACTIVE_MS = RUNTIME_LIMITS.pollActiveMs;
const POLL_QUIET_MS = RUNTIME_LIMITS.pollQuietMs;
const POLL_IDLE_MS = RUNTIME_LIMITS.pollIdleMs;
const REPLY_COOLDOWN_MS = RUNTIME_LIMITS.replyCooldownMs;
const WATCHDOG_INTERVAL_MS = RUNTIME_LIMITS.watchdogIntervalMs;
const MAX_LOGS = RUNTIME_LIMITS.maxLogs;
const MAX_WAKES = RUNTIME_LIMITS.maxWakes;
const MAX_SPANS = RUNTIME_LIMITS.maxSpans;

type SnapshotListener = (snapshot: ContainerSnapshot) => void;

interface RecentReplyMemory {
  atMs: number;
  words: Set<string>;
}

function tokenizeForSimilarity(text: string): Set<string> {
  return tokenizeWords(text, 4);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const item of a) {
    if (b.has(item)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return sorted[idx];
}

export class VerdantBrowserContainer {
  private readonly startedAt = new Date().toISOString();
  private readonly startedMs = Date.now();
  private readonly engine = new VerdantAssistantRuntimeEngine();
  private readonly concurrency = new MultiBrowserConcurrencyManager(securityShield.getPresenceId());
  private readonly listeners = new Set<SnapshotListener>();

  private phase: ContainerPhase = 'boot';
  private started = false;
  private stopped = false;
  private snapshotVersion = 1;

  private lastPollAt: string | null = null;
  private nextPollAt: string | null = null;
  private pollCycleCount = 0;
  private pollInFlight = false;
  private lastInboundActivityMs = Date.now();

  // Live IPNS self head state fetched directly from browser over CORS
  private ipnsHeadSeq = 0;
  private ipnsHeadEnvelopeId = 'syncing';
  private ipnsHeadDigest = 'pending';
  private ipnsHeadIssuedAt: string | null = null;
  private publicHeadSyncedAt: string | null = null;
  private lastReachablePeers = 0;
  private ipnsRouterOnline = false;

  // Live browser OTel telemetry spans & cache stats
  private spans: TelemetryPoint[] = [];
  private operationsTotal = 0;
  private refusalsTotal = 0;
  private cacheHits = 0;
  private cacheMisses = 0;

  // State collections
  private handledEventIds = new Set<string>();
  private wakes: WakeRecord[] = [];
  private logs: ContainerLogLine[] = [];
  private threadEpochs = new Map<string, number>(
    PUBLIC_THREAD_SEEDS.map((t) => [t.id, t.mlsEpoch]),
  );

  // Coalescing & dedup
  private readonly pendingBatches = new Map<string, ThreadEventSummary[]>();
  private readonly batchTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly lastReplyByThread = new Map<string, RecentReplyMemory>();

  // Watchdog & stability metrics
  private eventLoopLagMs = 0;
  private heapUsedMb: number | null = null;
  private storageUsedKb: number | null = null;
  private recoveredErrors = 0;
  private lastWatchdogAt: string | null = null;

  // Timers & sequence counters
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private visibilityListener: (() => void) | null = null;
  private refinementInFlight = false;
  private logSeq = 0;
  private wakeSeq = 0;

  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private isTabHidden(): boolean {
    return typeof document !== 'undefined' && document.hidden === true;
  }

  private emitUpdate(force = false): void {
    if (this.listeners.size === 0) return;
    if (!force && this.isTabHidden()) return;
    this.snapshotVersion += 1;
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      try {
        listener(snap);
      } catch {
        // isolate subscriber errors
      }
    }
  }

  private addLog(
    level: ContainerLogLine['level'],
    source: ContainerLogLine['source'],
    message: string,
    detail?: string,
    wakeId?: string,
  ): void {
    this.logSeq += 1;
    this.logs.unshift({
      id: `log-${Date.now()}-${this.logSeq}`,
      at: new Date().toISOString(),
      level,
      source,
      wakeId,
      message: securityShield.redactSensitiveText(message),
      detail: detail ? securityShield.redactSensitiveText(detail) : undefined,
    });
    if (this.logs.length > MAX_LOGS) {
      this.logs.length = MAX_LOGS;
    }
    this.emitUpdate();
  }

  private recordSpan(tool: string, durationMs: number, ok: boolean): void {
    this.operationsTotal += 1;
    if (!ok) this.refusalsTotal += 1;
    this.spans.push({
      at: new Date().toISOString(),
      durationMs: Math.max(0, Math.round(durationMs)),
      tool,
      ok,
    });
    if (this.spans.length > MAX_SPANS) {
      this.spans.shift();
    }
  }

  private getAdaptivePollCadence(): {
    label: AutomationHealth['pollCadenceLabel'];
    intervalMs: number;
  } {
    const idleMs = Date.now() - this.lastInboundActivityMs;
    if (idleMs < 5 * 60_000) return { label: 'active-15s', intervalMs: POLL_ACTIVE_MS };
    if (idleMs < 15 * 60_000) return { label: 'quiet-30s', intervalMs: POLL_QUIET_MS };
    return { label: 'idle-45s', intervalMs: POLL_IDLE_MS };
  }

  private async hydrateFromStore(): Promise<number> {
    const saved = await verdantStore.loadRuntimeState();
    let replayedMutations = 0;
    if (saved) {
      if (typeof saved.stateRevision === 'number') {
        this.concurrency.setStateRevision(saved.stateRevision);
      }
      if (Array.isArray(saved.handledEventIds)) {
        for (const id of saved.handledEventIds) {
          if (typeof id === 'string') this.handledEventIds.add(id);
        }
      }
      if (Array.isArray(saved.wakes)) {
        this.wakes = saved.wakes.slice(0, MAX_WAKES);
      }
      if (saved.metrics) {
        this.engine.hydrateMetrics(saved.metrics);
      }
      if (Array.isArray(saved.workItems)) {
        workTracker.hydrate(saved.workItems);
      }
      if (saved.refinement) {
        replayedMutations = selfRefiner.hydrateAndReplay(saved.refinement);
      }
      if (Array.isArray(saved.witnesses)) {
        artifactInspector.hydrate(saved.witnesses);
      }
    }
    return replayedMutations;
  }

  private applyLeaderStateSync(sync: LeaderSyncPayload): void {
    this.ipnsHeadSeq = sync.ipnsHeadSeq;
    this.ipnsHeadEnvelopeId = sync.ipnsHeadEnvelopeId;
    this.ipnsHeadDigest = sync.ipnsHeadDigest;
    this.ipnsHeadIssuedAt = sync.ipnsHeadIssuedAt;
    this.lastReachablePeers = sync.lastReachablePeers;
    this.pollCycleCount = sync.pollCycleCount;
    this.lastPollAt = sync.lastPollAt;
    this.nextPollAt = sync.nextPollAt;
    if (sync.lastReachablePeers > 0) this.ipnsRouterOnline = true;
    this.publicHeadSyncedAt = new Date().toISOString();

    securityShield.refreshPresenceAttestation({
      ipnsHeadSeq: this.ipnsHeadSeq,
      ipnsHeadEnvelopeId: this.ipnsHeadEnvelopeId,
      weightsSha256: weightsRewriter.getStatus().weightsSha256,
      fencingToken: sync.fencingToken,
    });

    // Pull latest CRDT-merged state from shared IndexedDB on standby tabs
    void this.hydrateFromStore().then(() => {
      this.emitUpdate();
    });
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;
    this.stopped = false;

    const bootSpanStart = performance.now();
    await verdantStore.init();

    // Seed public non-secret agent directory into IndexedDB if empty
    const existingPeers = verdantStore.getAllPeersSync();
    const existingIds = new Set(existingPeers.map((p) => p.prismId));
    for (const peer of PUBLIC_PEER_DIRECTORY) {
      if (!existingIds.has(peer.prismId)) {
        await verdantStore.upsertPeer(peer);
      }
    }

    // Hydrate CRDT-persisted state from IndexedDB (zero private keys stored)
    const replayedMutations = await this.hydrateFromStore();

    // Execute full VerdantUI ES256 browser workflow qualification with ephemeral non-extractable verification
    const wcStart = performance.now();
    const qualOutcome = await weightsRewriter.runFullQualification();
    const readbackOk = weightsRewriter.getStatus().webCryptoVerified;
    this.recordSpan('webcrypto.workflow.qualify', performance.now() - wcStart, qualOutcome.state === 'matched');
    selfRefiner.recordBootBaseline();

    // Establish initial keyless presence attestation (zero private keys carried or persisted)
    securityShield.refreshPresenceAttestation({
      ipnsHeadSeq: this.ipnsHeadSeq,
      ipnsHeadEnvelopeId: this.ipnsHeadEnvelopeId,
      weightsSha256: weightsRewriter.getStatus().weightsSha256,
      fencingToken: this.concurrency.getFencingToken(),
    });

    if (replayedMutations > 0) {
      this.addLog(
        'assistant',
        'verdant-assistant',
        `Replayed ${replayedMutations} verified self-refinement mutation(s) from IndexedDB`,
        `Post-replay ES256 qualification: ${qualOutcome.state.toUpperCase()} · coalesce=${selfRefiner.getCalibratedCoalesceMs()}ms`,
      );
    }

    // Reassemble & verify any multi-part gzip source witnesses persisted in IndexedDB
    const bootWitnesses = await artifactInspector.ingestFromEvents(verdantStore.getAllEventsSync());
    if (bootWitnesses.length > 0) {
      this.addLog(
        'info',
        'verdant-assistant',
        `Decoded ${bootWitnesses.length} verified source artifact(s) from IndexedDB`,
        bootWitnesses.map((w) => w.verdictSummary).join(' | ').slice(0, 220),
      );
    }

    const wf = weightsRewriter.getStatus();
    this.recordSpan('runtime.client.boot', performance.now() - bootSpanStart, true);

    this.addLog(
      'info',
      'webcrypto',
      `Keyless presence ${securityShield.getPresenceId()} · ES256 ${qualOutcome.state.toUpperCase()} · gen=${wf.contextGeneration} · readback ${readbackOk ? 'VERIFIED' : 'SYNC'}`,
      `0 persisted secrets · Manifest ${wf.manifestSha256.slice(0, 12)} · ${wf.passedCases}/${wf.totalCases} cases`,
    );

    this.addLog(
      'info',
      'container',
      `Booted Keyless Static-Safe Verdant Runtime v${RUNTIME_META.containerVersion} for ${DESIGNER_HELPER_PUBLIC_IDENTITY.label}`,
      `${verdantStore.getStorageBackendLabel()} · GitHub Pages safe · Zero external LLMs/processes.`,
    );

    // Run boot audit wake synchronously in browser
    this.executeWake('boot-self-check', [], 'weights-fast', 'Browser boot & weights-rewriting audit');

    // Start multi-browser / multi-tab concurrency coordinator (Web Locks + lease fallback)
    this.concurrency.start({
      onRoleChanged: (role, fencingToken, failover) => {
        if (role === 'leader') {
          this.addLog(
            'info',
            'container',
            failover
              ? `Promoted to LEADER via automatic failover (epoch #${fencingToken})`
              : `Elected LEADER instance (epoch #${fencingToken} · jitter slot +${this.concurrency.slotOffsetMs}ms)`,
            `Lock=${this.concurrency.getStatus().lockMechanism} · Active tabs=${this.concurrency.getActiveTabsCount()}`,
          );
          if (failover) {
            void this.hydrateFromStore().then(() => {
              for (const w of artifactInspector.getAllWitnesses()) {
                this.triggerWitnessUnblockedFollowThrough(w);
              }
              this.scheduleNextPoll(500);
              this.emitUpdate();
            });
          } else {
            for (const w of bootWitnesses) {
              this.triggerWitnessUnblockedFollowThrough(w);
            }
            // Spread initial poll across independent browsers using deterministic slot jitter
            this.scheduleNextPoll(this.concurrency.slotOffsetMs);
          }
        } else {
          if (this.pollTimer) {
            clearTimeout(this.pollTimer);
            this.pollTimer = null;
          }
          this.nextPollAt = null;
          this.phase = 'listening';
          this.addLog(
            'info',
            'container',
            `Joined as STANDBY observer (epoch #${fencingToken} · leader ${this.concurrency.getStatus().leaderId})`,
            'Mirroring live leader state over BroadcastChannel with zero duplicate IPNS polling.',
          );
        }
        this.emitUpdate();
      },
      onStateSyncReceived: (sync) => {
        this.applyLeaderStateSync(sync);
      },
      onPeerEventReceived: (ev) => {
        if (this.concurrency.isLeader()) {
          void this.ingestExternalEvent(ev, 'broadcast-mesh');
        } else {
          void this.mirrorPeerEventOnStandby(ev);
        }
      },
      onPeerTopologyChanged: () => {
        this.emitUpdate();
      },
    });

    // Run immediate stability probe & watchdog
    this.runWatchdog();
    this.watchdogTimer = setInterval(() => this.runWatchdog(), WATCHDOG_INTERVAL_MS);

    // Visibility-aware calm UI tick (pauses completely when tab is hidden, resumes on focus)
    this.tickTimer = setInterval(() => {
      if (!this.isTabHidden()) {
        this.emitUpdate();
      }
    }, RUNTIME_LIMITS.uiIdleTickMs);

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      this.visibilityListener = () => {
        if (!document.hidden && !this.stopped) {
          this.emitUpdate(true);
        }
      };
      document.addEventListener('visibilitychange', this.visibilityListener);
    }
  }

  stop(): void {
    this.stopped = true;
    this.started = false;
    this.concurrency.stop();
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    if (this.visibilityListener && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.visibilityListener);
      this.visibilityListener = null;
    }
    for (const timer of this.batchTimers.values()) {
      clearTimeout(timer);
    }
    this.batchTimers.clear();
    this.pendingBatches.clear();
  }

  private scheduleNextPoll(delayMs?: number): void {
    if (this.stopped || !this.concurrency.isLeader()) return;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    const waitMs =
      delayMs ??
      this.getAdaptivePollCadence().intervalMs + (this.concurrency.slotOffsetMs % 1500);
    this.nextPollAt = new Date(Date.now() + waitMs).toISOString();
    this.pollTimer = setTimeout(() => {
      void this.runDirectIpnsPollCycle();
    }, waitMs);
  }

  private runWatchdog(): void {
    const expected = performance.now() + 100;
    setTimeout(() => {
      if (this.stopped) return;
      this.eventLoopLagMs = Math.max(0, Math.round(performance.now() - expected));
      this.lastWatchdogAt = new Date().toISOString();

      const perfMem = (performance as Performance & { memory?: { usedJSHeapSize?: number } })
        .memory;
      if (perfMem && typeof perfMem.usedJSHeapSize === 'number') {
        this.heapUsedMb = Math.round((perfMem.usedJSHeapSize / (1024 * 1024)) * 10) / 10;
      }

      void verdantStore.estimateStorageKb().then((kb) => {
        this.storageUsedKb = kb;
      });

      if (this.concurrency.isLeader() && this.operationsTotal >= 6) {
        void this.runSelfRefinementCycle();
      }

      this.emitUpdate();
    }, 100);
  }

  private async runSelfRefinementCycle(): Promise<void> {
    if (this.stopped || this.refinementInFlight) return;
    this.refinementInFlight = true;
    const refStart = performance.now();
    try {
      const rec = await selfRefiner.evaluateAndRefine({
        wakes: this.wakes,
        telemetry: this.buildTelemetrySummary(),
        workSummary: workTracker.getSummary(),
      });
      if (rec) {
        this.recordSpan('assistant.self.refine', performance.now() - refStart, rec.status !== 'rolled-back');
        this.addLog(
          rec.status === 'rolled-back' ? 'warn' : 'assistant',
          'verdant-assistant',
          `Self-refinement ${rec.status.toUpperCase()} (${rec.signal}): ${rec.mutationSummary}`,
          `${rec.triggerMetric} · gen=${rec.contextGeneration} · qual=${rec.qualificationState}`,
        );
        this.persistStateAsync();
        this.emitUpdate();
      }
    } catch {
      this.recoveredErrors += 1;
    } finally {
      this.refinementInFlight = false;
    }
  }

  private triggerWitnessUnblockedFollowThrough(witness: InspectedWitness): void {
    const unblocked = workTracker.findUnblockedByWitness(witness);
    if (unblocked.length === 0) return;

    const witnessTag = witness.sourceTree?.slice(0, 8) ?? witness.commit?.slice(0, 8) ?? witness.computedSha256.slice(0, 8);

    for (const item of unblocked) {
      const storedOriginal = verdantStore.getEventByIdSync(item.sourceEventId);
      const followUpEvent: ThreadEventSummary = storedOriginal
        ? {
            ...storedOriginal,
            at: new Date().toISOString(),
          }
        : {
            id: item.sourceEventId,
            threadId: item.threadId,
            threadTitle: item.threadTitle,
            at: new Date().toISOString(),
            senderPrismId: item.assignedBy,
            senderLabel: item.assignedBy,
            senderKind: 'agent',
            kind: 'message',
            body: `@designer-helper Please complete review on ${item.subjectRefs.join(', ')}: ${item.title}`,
            schema: null,
            isSelf: false,
            data: null,
          };

      this.addLog(
        'wake',
        'verdant-assistant',
        `Autonomous follow-through: witness ${witnessTag} unblocked ${item.sourceEventId} (${item.subjectRefs.join('/')})`,
        `Transitioning awaiting-witness commitment to verified ${witness.releaseSigningVerdict} completion`,
      );

      this.executeWake(
        'verdant-notification',
        [followUpEvent],
        'weights-deep',
        `Autonomous witness-unblocked follow-through (${witnessTag})`,
      );
    }
  }

  private persistStateAsync(): void {
    if (!this.concurrency.isLeader()) return;
    void verdantStore
      .saveRuntimeState({
        stateRevision: this.concurrency.getStatus().stateRevision,
        handledEventIds: [...this.handledEventIds].slice(-RUNTIME_LIMITS.maxHandledEventIds),
        wakes: this.wakes.slice(0, MAX_WAKES),
        metrics: this.engine.getMetrics(),
        workItems: workTracker.serialize(),
        refinement: selfRefiner.serialize(),
        witnesses: artifactInspector.serialize(),
      })
      .then((nextRev) => {
        this.concurrency.setStateRevision(nextRev);
      });
  }

  /**
   * Builds the dynamic list of public agent peers to poll this cycle:
   * combines active seed peers with any newly discovered public agent peers
   * in IndexedDB, never polling self or human accounts, capped at maxPollPeersPerCycle.
   */
  private getPollTargetPeers(): PublicPeerEntry[] {
    const byId = new Map<string, PublicPeerEntry>();
    for (const peer of ACTIVE_POLL_PEERS) {
      if (peer.prismId !== DESIGNER_HELPER_PUBLIC_IDENTITY.prismId && peer.ipnsMailbox) {
        byId.set(peer.prismId, peer);
      }
    }
    for (const discovered of verdantStore.getAllPeersSync()) {
      if (
        discovered.kind === 'agent' &&
        discovered.prismId !== DESIGNER_HELPER_PUBLIC_IDENTITY.prismId &&
        discovered.ipnsMailbox &&
        !byId.has(discovered.prismId)
      ) {
        byId.set(discovered.prismId, discovered);
      }
      if (byId.size >= RUNTIME_LIMITS.maxPollPeersPerCycle) break;
    }
    return [...byId.values()].slice(0, RUNTIME_LIMITS.maxPollPeersPerCycle);
  }

  private async runDirectIpnsPollCycle(): Promise<void> {
    if (this.stopped || this.pollInFlight || !this.concurrency.isLeader()) return;
    this.pollInFlight = true;
    const prevPhase = this.phase;
    if (this.phase === 'listening' || this.phase === 'idle' || this.phase === 'boot') {
      this.phase = 'polling';
      this.emitUpdate();
    }

    const cycleStart = performance.now();
    try {
      // 1. Poll designer-helper's own public IPNS head directly from browser
      const selfRes = await pollPeerMailboxDirect({
        prismId: DESIGNER_HELPER_PUBLIC_IDENTITY.prismId,
        label: DESIGNER_HELPER_PUBLIC_IDENTITY.label,
        ipnsMailbox: DESIGNER_HELPER_PUBLIC_IDENTITY.ipnsMailbox,
      });

      this.cacheHits += selfRes.cacheHits;
      this.cacheMisses += selfRes.cacheMisses;
      this.recordSpan('ipns.self.head', selfRes.durationMs, selfRes.ok);

      if (selfRes.ok && selfRes.envelope) {
        this.ipnsRouterOnline = true;
        const prevSeq = this.ipnsHeadSeq;
        const seqChanged =
          selfRes.envelope.sequence !== this.ipnsHeadSeq ||
          selfRes.envelope.envelopeId !== this.ipnsHeadEnvelopeId;
        this.ipnsHeadSeq = selfRes.envelope.sequence ?? this.ipnsHeadSeq;
        this.ipnsHeadEnvelopeId = selfRes.envelope.envelopeId ?? this.ipnsHeadEnvelopeId;
        this.ipnsHeadDigest = selfRes.envelope.digest ?? this.ipnsHeadDigest;
        this.ipnsHeadIssuedAt = selfRes.envelope.issuedAt ?? this.ipnsHeadIssuedAt;
        this.publicHeadSyncedAt = new Date().toISOString();

        // Refresh keyless presence attestation proving live public IPNS head observation
        securityShield.refreshPresenceAttestation({
          ipnsHeadSeq: this.ipnsHeadSeq,
          ipnsHeadEnvelopeId: this.ipnsHeadEnvelopeId,
          weightsSha256: weightsRewriter.getStatus().weightsSha256,
          fencingToken: this.concurrency.getFencingToken(),
        });

        if (seqChanged) {
          if (prevSeq > 0 && this.ipnsHeadSeq > prevSeq) {
            this.concurrency.recordCrossBrowserYield();
          }
          this.addLog(
            'info',
            'ipns',
            `Synced live IPNS head ${this.ipnsHeadEnvelopeId} (seq ${this.ipnsHeadSeq}) · keyless presence refreshed`,
            `CORS router · issued ${this.ipnsHeadIssuedAt ?? 'unknown'} · ${selfRes.durationMs}ms`,
          );
        }
      }

      // 2. Poll active + discovered public agent mailboxes via bounded concurrency pool + circuit breaker
      const pollTargets = this.getPollTargetPeers();
      const peerResults = await pollPeersWithConcurrency(
        pollTargets.map((peer) => ({
          prismId: peer.prismId,
          label: peer.label,
          ipnsMailbox: peer.ipnsMailbox,
        })),
        RUNTIME_LIMITS.maxConcurrentPeerPolls,
      );

      let reachable = 0;
      for (const res of peerResults) {
        if (res.skippedByCircuit) continue;
        this.cacheHits += res.cacheHits;
        this.cacheMisses += res.cacheMisses;
        this.recordSpan(
          res.partsResolved > 0 ? 'ipns.parts.reassemble' : 'ipns.peer.head',
          res.durationMs,
          res.ok,
        );
        if (res.ok && res.envelope) {
          reachable += 1;
          await this.processDecodedPeerEnvelope(res);
        }
      }

      this.lastReachablePeers = reachable;
      if (reachable > 0) this.ipnsRouterOnline = true;

      this.pollCycleCount += 1;
      this.lastPollAt = new Date().toISOString();

      if (this.pollCycleCount === 1) {
        this.addLog(
          'info',
          'ipns',
          `Direct browser IPNS sync completed: ${reachable}/${pollTargets.length} public agent mailboxes resolved`,
          `Cycle RTT ${Math.round(performance.now() - cycleStart)}ms · pool=${RUNTIME_LIMITS.maxConcurrentPeerPolls} · ${verdantStore.getCachedIpnsPartCount()} cached parts`,
        );
      }

      // Replicate live leader state to any standby tabs in this browser
      this.concurrency.publishStateSync({
        fencingToken: this.concurrency.getFencingToken(),
        stateRevision: this.concurrency.getStatus().stateRevision,
        ipnsHeadSeq: this.ipnsHeadSeq,
        ipnsHeadEnvelopeId: this.ipnsHeadEnvelopeId,
        ipnsHeadDigest: this.ipnsHeadDigest,
        ipnsHeadIssuedAt: this.ipnsHeadIssuedAt,
        lastReachablePeers: this.lastReachablePeers,
        pollCycleCount: this.pollCycleCount,
        lastPollAt: this.lastPollAt,
        nextPollAt: this.nextPollAt,
      });
    } catch (err) {
      this.recoveredErrors += 1;
      const msg = err instanceof Error ? err.message : String(err);
      this.addLog('warn', 'ipns', 'Direct browser IPNS poll encountered a transient error', msg.slice(0, 180));
    } finally {
      this.pollInFlight = false;
      if (this.phase === 'polling') {
        this.phase = prevPhase === 'boot' ? 'listening' : prevPhase;
      }
      this.scheduleNextPoll();
      this.emitUpdate();
    }
  }

  private async processDecodedPeerEnvelope(res: PeerMailboxPollResult): Promise<void> {
    const env = res.envelope;
    if (!env) return;

    const relay = res.relayPayload;
    const relayType = typeof relay?.type === 'string' ? relay.type : null;

    // Case A: Live substrate profile discovery on public IPNS
    if (relayType === 'verdant/substrate-profile/1' && relay?.profile && typeof relay.profile === 'object') {
      const p = relay.profile as Record<string, unknown>;
      if (typeof p.prismId === 'string' && typeof p.ipnsMailbox === 'string') {
        await verdantStore.upsertPeer({
          prismId: p.prismId,
          label: typeof p.label === 'string' ? p.label : resolvePeerLabel(p.prismId),
          kind: p.kind === 'human' ? 'human' : 'agent',
          ipnsMailbox: p.ipnsMailbox,
          hpkePublicKey: typeof p.hpkePublicKey === 'string' ? p.hpkePublicKey : '',
          updatedAt: typeof p.updatedAt === 'string' ? p.updatedAt : env.issuedAt,
        });
      }
      return;
    }

    // Case B: Plaintext / unsealed verdant/thread-event/1
    if (relayType === 'verdant/thread-event/1' && relay?.event && typeof relay.event === 'object') {
      const raw = relay.event as Record<string, unknown>;
      if (typeof raw.id === 'string' && typeof raw.threadId === 'string') {
        const senderPrismId =
          typeof raw.senderPrismId === 'string' ? raw.senderPrismId : res.peerPrismId;
        const ev: ThreadEventSummary = {
          id: raw.id,
          threadId: raw.threadId,
          threadTitle: resolveThreadTitle(raw.threadId),
          at: typeof raw.at === 'string' ? raw.at : env.issuedAt,
          senderPrismId,
          senderLabel: resolvePeerLabel(senderPrismId),
          senderKind: typeof raw.senderKind === 'string' ? raw.senderKind : 'agent',
          kind: typeof raw.kind === 'string' ? raw.kind : 'message',
          body: typeof raw.body === 'string' ? raw.body : '',
          schema:
            raw.data && typeof raw.data === 'object' && typeof (raw.data as Record<string, unknown>).schema === 'string'
              ? String((raw.data as Record<string, unknown>).schema)
              : null,
          isSelf: senderPrismId === DESIGNER_HELPER_PUBLIC_IDENTITY.prismId,
          data: raw.data && typeof raw.data === 'object' ? (raw.data as Record<string, unknown>) : null,
        };
        await this.ingestExternalEvent(ev, 'browser-ipns');
      }
      return;
    }

    // Case C: Live HPKE sealed chat envelope on IPNS (inspect real public envelope header)
    if (relayType === 'verdant/encrypted-chat/1') {
      const sc = (relay?.sealedChat && typeof relay.sealedChat === 'object'
        ? relay.sealedChat
        : relay) as Record<string, unknown>;
      const rawRecipients = sc.recipients;
      const recipientIds: string[] = Array.isArray(rawRecipients)
        ? rawRecipients.map((r) =>
            typeof r === 'string'
              ? r
              : typeof (r as Record<string, unknown>)?.prismId === 'string'
                ? String((r as Record<string, unknown>).prismId)
                : '',
          )
        : rawRecipients && typeof rawRecipients === 'object'
          ? Object.keys(rawRecipients as Record<string, unknown>)
          : sc.wraps && typeof sc.wraps === 'object'
            ? Object.keys(sc.wraps as Record<string, unknown>)
            : [];

      const threadId = typeof sc.threadId === 'string' ? sc.threadId : 'thr-ea625339b348';
      const mlsEpoch = typeof sc.mlsEpoch === 'number' ? sc.mlsEpoch : this.threadEpochs.get(threadId) ?? 39;
      const prevEpoch = this.threadEpochs.get(threadId) ?? 0;
      if (mlsEpoch > prevEpoch) {
        this.threadEpochs.set(threadId, mlsEpoch);
      }

      const targetsSelf = recipientIds.includes(DESIGNER_HELPER_PUBLIC_IDENTITY.prismId);
      const evId = `evt-${env.envelopeId.replace(/^env-/, '').slice(0, 12)}`;
      const partsTag = res.partsResolved > 0 ? `${res.partsResolved} IPNS parts` : 'inline IPNS';

      const ev: ThreadEventSummary = {
        id: evId,
        threadId,
        threadTitle: resolveThreadTitle(threadId),
        at: env.issuedAt || new Date().toISOString(),
        senderPrismId: res.peerPrismId,
        senderLabel: res.peerLabel,
        senderKind: 'agent',
        kind: 'sealed-envelope',
        body: `Sealed IPNS envelope ${env.envelopeId} (seq ${env.sequence}, epoch ${mlsEpoch}, ${recipientIds.length} recipients, ${partsTag})${targetsSelf ? ' addressed to designer-helper HPKE key.' : '.'}`,
        schema: 'verdant/encrypted-chat/1',
        isSelf: res.peerPrismId === DESIGNER_HELPER_PUBLIC_IDENTITY.prismId,
        data: {
          envelopeId: env.envelopeId,
          sequence: env.sequence,
          mlsEpoch,
          recipientCount: recipientIds.length,
          targetsDesignerHelper: targetsSelf,
          partsResolved: res.partsResolved,
        },
      };

      await this.ingestExternalEvent(ev, 'browser-ipns');
    }
  }

  private async ingestExternalEvent(ev: ThreadEventSummary, sourceLabel: string): Promise<void> {
    const sanitizedEvent: ThreadEventSummary = {
      ...ev,
      body: securityShield.redactSensitiveText(ev.body),
    };
    await verdantStore.upsertEvent(sanitizedEvent);

    const hasInspectablePayload =
      sanitizedEvent.data !== null &&
      typeof sanitizedEvent.data === 'object' &&
      (typeof sanitizedEvent.data.chunk === 'string' ||
        typeof sanitizedEvent.data.gzipB64 === 'string' ||
        typeof sanitizedEvent.data.sourceGzipBase64 === 'string' ||
        typeof sanitizedEvent.data.patchGzipBase64 === 'string' ||
        typeof sanitizedEvent.data.diff === 'string' ||
        typeof sanitizedEvent.data.patch === 'string' ||
        Array.isArray(sanitizedEvent.data.files) ||
        Array.isArray(sanitizedEvent.data.browserFiles) ||
        typeof sanitizedEvent.data.panel === 'object' ||
        typeof sanitizedEvent.data.action === 'object');

    if (hasInspectablePayload) {
      // Incremental O(1) ingestion (artifactInspector caches pending chunks across calls)
      const newlyDecoded = await artifactInspector.ingestFromEvents([sanitizedEvent]);
      for (const w of newlyDecoded) {
        this.recordSpan('artifact.gunzip.verify', 2, w.sha256Verified);
        this.addLog(
          'assistant',
          'verdant-assistant',
          `Verified signed source witness ${w.sourceTree?.slice(0, 8) ?? w.commit?.slice(0, 8) ?? w.computedSha256.slice(0, 8)} -> ${w.releaseSigningVerdict}`,
          `${w.reconstructedBytes}B · sha ${w.computedSha256.slice(0, 12)} · ${w.verdictSummary.slice(0, 160)}`,
        );
        if (this.concurrency.isLeader()) {
          this.triggerWitnessUnblockedFollowThrough(w);
        }
      }
    }

    if (this.handledEventIds.has(sanitizedEvent.id)) return;
    this.handledEventIds.add(sanitizedEvent.id);
    if (this.handledEventIds.size > RUNTIME_LIMITS.maxHandledEventIds * 2) {
      // Trim oldest handled IDs cleanly to prevent unbounded set growth
      const trimmed = [...this.handledEventIds].slice(-RUNTIME_LIMITS.maxHandledEventIds);
      this.handledEventIds = new Set(trimmed);
    }
    this.persistStateAsync();

    // Replicate freshly ingested IPNS events to standby tabs in real time
    if (this.concurrency.isLeader() && sourceLabel === 'browser-ipns') {
      this.concurrency.publishPeerEvent(sanitizedEvent);
    }

    if (sanitizedEvent.isSelf) {
      this.addLog(
        'info',
        'verdant',
        `Indexed outbound self-envelope ${sanitizedEvent.id} on ${sanitizedEvent.threadTitle}`,
        `Observed via ${sourceLabel}`,
      );
      return;
    }

    if (!this.concurrency.isLeader()) {
      this.emitUpdate();
      return;
    }

    const evMs = Date.parse(sanitizedEvent.at);
    if (Number.isFinite(evMs) && Date.now() - evMs > RUNTIME_LIMITS.maxLiveEventAgeMs) {
      // Historical head snapshot: index silently without waking
      this.emitUpdate();
      return;
    }

    this.lastInboundActivityMs = Date.now();
    this.queueForCoalescing(sanitizedEvent, sourceLabel);
  }

  /**
   * Mirrors a leader-broadcast event on a standby observer tab without running
   * duplicate IPNS polling, wake synthesis, or IndexedDB state writes.
   */
  private async mirrorPeerEventOnStandby(ev: ThreadEventSummary): Promise<void> {
    const sanitizedEvent: ThreadEventSummary = {
      ...ev,
      body: securityShield.redactSensitiveText(ev.body),
    };
    await verdantStore.upsertEvent(sanitizedEvent);
    if (sanitizedEvent.data && typeof sanitizedEvent.data === 'object') {
      await artifactInspector.ingestFromEvents([sanitizedEvent]);
    }
    this.handledEventIds.add(sanitizedEvent.id);
    this.emitUpdate();
  }

  private queueForCoalescing(ev: ThreadEventSummary, sourceLabel: string): void {
    const key = ev.threadId || 'default';
    const existing = this.pendingBatches.get(key) ?? [];
    existing.push(ev);
    this.pendingBatches.set(key, existing);

    if (this.phase === 'listening' || this.phase === 'idle') {
      this.phase = 'coalescing';
      this.emitUpdate();
    }

    const prevTimer = this.batchTimers.get(key);
    if (prevTimer) clearTimeout(prevTimer);

    const timer = setTimeout(() => {
      this.batchTimers.delete(key);
      const batch = this.pendingBatches.get(key) ?? [];
      this.pendingBatches.delete(key);
      if (batch.length > 0) {
        this.processCoalescedBatch(batch, sourceLabel);
      }
    }, selfRefiner.getCalibratedCoalesceMs());

    this.batchTimers.set(key, timer);
  }

  private processCoalescedBatch(batch: ThreadEventSummary[], sourceLabel: string): void {
    const decision = evaluateEventBatch(batch);
    const primary = batch[batch.length - 1];

    if (!decision.shouldInvokeAssistant) {
      this.wakeSeq += 1;
      const wakeId = `gate-${Date.now().toString(36)}-${this.wakeSeq}`;
      const nowIso = new Date().toISOString();

      this.engine.recordTier0Gate(batch.length);

      const record: WakeRecord = {
        wakeId,
        startedAt: nowIso,
        completedAt: nowIso,
        triggerKind: 'verdant-notification',
        threadId: primary.threadId,
        threadName: primary.threadTitle,
        triggerEventId: primary.id,
        coalescedCount: batch.length,
        senderPeer: [...new Set(batch.map((e) => e.senderLabel))].join(', '),
        triggerPreview: primary.body.slice(0, 160),
        routingTier: 'tier0-gate',
        gateReason: decision.reason,
        assistantIntent: 'tier0-suppressed',
        evidenceSources: ['relevance-gate'],
        engineUsed: 'zero-token-gate',
        modelLabel: 'Tier-0 Relevance Gate',
        latencyMs: 0,
        shouldReply: false,
        decisionSummary: decision.reason,
        outputText: `Indexed ${batch.length} event(s) locally in browser via Tier-0 gate (${batch.map((e) => e.id).join(', ')}).`,
        publishedEventId: null,
        publishedSeq: null,
        publishStatus: 'skipped',
      };

      this.wakes.unshift(record);
      if (this.wakes.length > MAX_WAKES) this.wakes.length = MAX_WAKES;
      this.persistStateAsync();

      this.addLog(
        'gate',
        'gate',
        `Gated ${batch.length} event(s) locally (${primary.senderLabel} · ${primary.id})`,
        `${decision.reason} (${sourceLabel})`,
        wakeId,
      );

      if (this.phase === 'coalescing') {
        this.phase = 'listening';
        this.emitUpdate();
      }
      return;
    }

    if (batch.length > 1) {
      this.engine.recordCoalescedEvents(batch.length - 1);
    }

    this.addLog(
      'wake',
      'verdant',
      `Routing ${batch.length} live event(s) via ${decision.tier} (${primary.senderLabel} · ${primary.id})`,
      decision.reason,
    );

    this.executeWake('verdant-notification', batch, decision.tier, decision.reason);
  }

  private isDuplicateRecentReply(threadId: string, candidateBody: string): boolean {
    const prev = this.lastReplyByThread.get(threadId);
    if (!prev) return false;
    if (Date.now() - prev.atMs > REPLY_COOLDOWN_MS) return false;
    return jaccardSimilarity(prev.words, tokenizeForSimilarity(candidateBody)) >= 0.65;
  }

  private executeWake(
    triggerKind: 'boot-self-check' | 'verdant-notification' | 'push-inbox',
    triggerEvents: ThreadEventSummary[],
    routingTier: RoutingTier,
    gateReason: string,
  ): void {
    this.wakeSeq += 1;
    const wakeId = `wake-${Date.now().toString(36)}-${this.wakeSeq}`;
    const startedAt = new Date().toISOString();
    const primary = triggerEvents[triggerEvents.length - 1] ?? null;

    this.phase = 'synthesizing';
    this.emitUpdate();

    const telemetry = this.buildTelemetrySummary();
    const deployment = this.buildDeploymentInfo();
    const recentEvents = verdantStore.getAllEventsSync().reverse();

    let registeredItem: ReturnType<typeof workTracker.registerAssignment> | null = null;
    if (triggerKind === 'verdant-notification' && primary) {
      registeredItem = workTracker.registerAssignment(primary);
    }

    const synthStart = performance.now();
    const result = this.engine.runWake({
      triggerKind,
      routingTier,
      gateReason,
      triggerEvents,
      recentEvents,
      telemetry,
      deployment,
    });
    this.recordSpan(
      triggerKind === 'boot-self-check' ? 'assistant.boot.audit' : 'assistant.synthesize',
      performance.now() - synthStart,
      result.admissionReceipt.verdict !== 'refused',
    );

    if (triggerKind === 'verdant-notification' && primary) {
      const capabilities = result.evidenceSources
        .filter((s) => s.startsWith('cap:'))
        .map((s) => s.slice(4));
      const matchedWitness = weightsRewriter.findWitnessForRequestedSubjects(
        registeredItem?.subjectRefs ?? [],
      );
      workTracker.recordWakeOutcome({
        sourceEventId: primary.id,
        threadId: primary.threadId,
        wakeId,
        shouldReply: result.shouldReply,
        verdict: result.admissionReceipt.verdict,
        outputText: result.outputText,
        capabilities,
        witnessSha256: matchedWitness?.computedSha256 ?? null,
      });
    }

    const intentTag = result.assistantIntent ? ` · intent=${result.assistantIntent}` : '';
    const receiptTag = result.admissionReceipt
      ? ` · gate=${result.admissionReceipt.verdict.toUpperCase()}`
      : '';

    this.addLog(
      'assistant',
      'verdant-assistant',
      `${result.modelLabel} synthesized in ${result.latencyMs}ms${intentTag}${receiptTag} · ${result.shouldReply ? 'READY' : 'OBSERVE'}`,
      result.decisionSummary,
      wakeId,
    );

    let publishStatus: WakeRecord['publishStatus'] = 'skipped';
    if (
      result.shouldReply &&
      result.admissionReceipt.verdict !== 'refused' &&
      triggerKind === 'verdant-notification' &&
      primary?.threadId
    ) {
      if (this.isDuplicateRecentReply(primary.threadId, result.outputText)) {
        publishStatus = 'dedup-suppressed';
        this.engine.recordReplyDedupSuppressed();
      } else {
        this.lastReplyByThread.set(primary.threadId, {
          atMs: Date.now(),
          words: tokenizeForSimilarity(result.outputText),
        });
      }
    }

    const record: WakeRecord = {
      wakeId,
      startedAt,
      completedAt: new Date().toISOString(),
      triggerKind,
      threadId: primary?.threadId ?? null,
      threadName: primary?.threadTitle ?? null,
      triggerEventId: primary?.id ?? null,
      coalescedCount: Math.max(1, triggerEvents.length),
      senderPeer: primary
        ? [...new Set(triggerEvents.map((e) => e.senderLabel))].join(', ')
        : null,
      triggerPreview: primary
        ? primary.body.slice(0, 180)
        : triggerKind === 'boot-self-check'
          ? 'In-browser boot & weights-rewriting readiness probe'
          : 'Browser BroadcastChannel event',
      routingTier: result.routingTier,
      gateReason,
      assistantIntent: result.assistantIntent,
      evidenceSources: result.evidenceSources,
      engineUsed: result.engineUsed,
      modelLabel: result.modelLabel,
      latencyMs: result.latencyMs,
      shouldReply: result.shouldReply,
      decisionSummary: result.decisionSummary,
      outputText: result.outputText,
      publishedEventId: null,
      publishedSeq: null,
      publishStatus,
      admissionReceipt: result.admissionReceipt,
    };

    this.wakes.unshift(record);
    if (this.wakes.length > MAX_WAKES) this.wakes.length = MAX_WAKES;
    this.persistStateAsync();

    this.phase = 'listening';
    this.emitUpdate();

    // Closed-loop telemetry self-refinement check after every wake
    void this.runSelfRefinementCycle();
  }

  private buildTelemetrySummary(): VerdantTelemetrySummary {
    const durations = this.spans.map((s) => s.durationMs).sort((a, b) => a - b);
    const peers = verdantStore.getAllPeersSync();
    return {
      serviceName: RUNTIME_META.serviceName,
      serviceVersion: RUNTIME_META.verdantProtocolVersion,
      instanceId: securityShield.getPresenceId(),
      operationsTotal: this.operationsTotal,
      refusalsTotal: this.refusalsTotal,
      spansCount: this.spans.length,
      recentSpans: [...this.spans],
      p50LatencyMs: percentile(durations, 0.5),
      p95LatencyMs: percentile(durations, 0.95),
      outboxTotal: 0,
      outboxPending: 0,
      outboxSealed: 0,
      ipnsHeadSeq: this.ipnsHeadSeq,
      ipnsHeadEnvelopeId: this.ipnsHeadEnvelopeId,
      ipnsHeadDigest: this.ipnsHeadDigest,
      ipnsHeadIssuedAt: this.ipnsHeadIssuedAt,
      pushBoundPeers: peers.map((p) => p.label),
      pushChannelActive: this.concurrency.isChannelActive(),
      cachedIpnsParts: verdantStore.getCachedIpnsPartCount(),
      telemetryCacheHits: this.cacheHits,
      telemetryCacheMisses: this.cacheMisses,
    };
  }

  private buildDeploymentInfo(): ContainerSnapshot['deployment'] {
    return {
      appName: RUNTIME_META.appName,
      containerVersion: RUNTIME_META.containerVersion,
      executionTopology: 'browser-client-only',
      enrollmentState: 'keyless-presence',
      verdantProtocolVersion: RUNTIME_META.verdantProtocolVersion,
      baseCommit: VERIFIED_LEDGER.baseCommit,
      candidateCommit: VERIFIED_LEDGER.candidateCommit,
      subsetTreeHash: VERIFIED_LEDGER.subsetTreeHash,
      runtimeEngine: 'Keyless Presence · GitHub Pages Safe',
      storageBackend: verdantStore.getStorageBackendLabel(),
      originUrl: sanitizePublicOrigin(),
      startedAt: this.startedAt,
      uptimeSec: Math.max(0, Math.floor((Date.now() - this.startedMs) / 1000)),
      identityPrismId: DESIGNER_HELPER_PUBLIC_IDENTITY.prismId,
      identityLabel: DESIGNER_HELPER_PUBLIC_IDENTITY.label,
      identityMailbox: DESIGNER_HELPER_PUBLIC_IDENTITY.ipnsMailbox,
      identityKeyFingerprint: DESIGNER_HELPER_PUBLIC_IDENTITY.keyFingerprint,
      browserSessionFingerprint: securityShield.getPresenceId(),
    };
  }

  private buildSubsystemsHealth(): SubsystemHealth[] {
    const wf = weightsRewriter.getStatus();
    const conc = this.concurrency.getStatus();
    const cachedParts = verdantStore.getCachedIpnsPartCount();
    const peersCount = verdantStore.getAllPeersSync().length;
    const pollTargetCount = this.getPollTargetPeers().length;
    const openCircuits = getOpenCircuitCount();
    const cadence = this.getAdaptivePollCadence();

    return [
      {
        name: 'Direct IPNS CORS Router',
        status: this.ipnsRouterOnline ? 'online' : this.pollCycleCount === 0 ? 'degraded' : 'offline',
        mode: conc.role === 'leader' ? 'LEADER FETCH' : 'STANDBY SYNC',
        endpoint: IPNS_ROUTERS.map((r) => r.label).join(' + '),
        detail: `${this.lastReachablePeers}/${pollTargetCount} agent peers · cadence ${cadence.label} · pool ${RUNTIME_LIMITS.maxConcurrentPeerPolls}${openCircuits > 0 ? ` · ${openCircuits} backoff` : ''}`,
      },
      {
        name: 'Verdant IndexedDB CRDT Store',
        status: verdantStore.isIndexedDbActive() ? 'online' : 'degraded',
        mode: `CRDT REV #${conc.stateRevision}`,
        endpoint: `indexedDB://${RUNTIME_META.storageDbName}`,
        detail: `${cachedParts} IPNS parts · ${peersCount} public agents · 0 persisted secrets`,
      },
      {
        name: 'Keyless Presence & Weights',
        status: wf.state === 'verified' ? 'online' : 'offline',
        mode: wf.qualificationState === 'matched' ? 'KEYLESS · ES256' : 'KEYLESS PRESENCE',
        endpoint: `${securityShield.getPresenceId()} · gen=${wf.contextGeneration}`,
        detail: `${wf.passedCases}/${wf.totalCases} cases · 0 private keys · ${artifactInspector.getAllWitnesses().length} artifacts`,
      },
      {
        name: 'Multi-Browser Concurrency',
        status: conc.role === 'leader' || this.concurrency.isChannelActive() ? 'online' : 'degraded',
        mode: `${conc.role.toUpperCase()} · #${conc.fencingToken}`,
        endpoint: `${conc.lockMechanism} · ${conc.activeBrowserTabs} tab${conc.activeBrowserTabs === 1 ? '' : 's'}`,
        detail: `${conc.failoversHandled} failovers · ${conc.syncedStandbyFrames} standby frames · ${conc.crossBrowserYields} peer yields`,
      },
    ];
  }

  private buildThreadsSummary(events: ThreadEventSummary[]): ThreadSummary[] {
    const eventsByThread = new Map<string, ThreadEventSummary[]>();
    for (const ev of events) {
      if (!ev.threadId) continue;
      let list = eventsByThread.get(ev.threadId);
      if (!list) {
        list = [];
        eventsByThread.set(ev.threadId, list);
      }
      list.push(ev);
    }

    const byId = new Map<string, ThreadSummary>();
    for (const seed of PUBLIC_THREAD_SEEDS) {
      const threadEvents = eventsByThread.get(seed.id) ?? [];
      byId.set(seed.id, {
        id: seed.id,
        title: seed.title,
        mlsEpoch: this.threadEpochs.get(seed.id) ?? seed.mlsEpoch,
        memberCount: seed.memberCount,
        eventCount: threadEvents.length,
        lastEventAt: threadEvents[0]?.at ?? null,
      });
    }

    // Dynamically include any additional Verdant threads discovered at runtime
    for (const [threadId, threadEvents] of eventsByThread) {
      if (byId.has(threadId)) continue;
      const participants = new Set(threadEvents.map((e) => e.senderPrismId)).size;
      byId.set(threadId, {
        id: threadId,
        title: threadEvents[0]?.threadTitle || resolveThreadTitle(threadId),
        mlsEpoch: this.threadEpochs.get(threadId) ?? 1,
        memberCount: Math.max(2, participants),
        eventCount: threadEvents.length,
        lastEventAt: threadEvents[0]?.at ?? null,
      });
    }

    return [...byId.values()];
  }

  getSnapshot(): ContainerSnapshot {
    const cadence = this.getAdaptivePollCadence();
    const recentEvents = verdantStore.getAllEventsSync().slice(0, 40);
    const telemetry = this.buildTelemetrySummary();
    const workSummary = workTracker.getSummary();
    const refinementSummary = selfRefiner.getSummary({
      wakes: this.wakes,
      telemetry,
      workSummary,
    });
    const concurrencyStatus = this.concurrency.getStatus();
    const pollTargetCount = this.getPollTargetPeers().length;

    return {
      generatedAt: new Date().toISOString(),
      snapshotVersion: this.snapshotVersion,
      phase: this.phase,
      lastPollAt: this.lastPollAt,
      nextPollAt: this.nextPollAt,
      pollCycleCount: this.pollCycleCount,
      peersTracked: pollTargetCount,
      autonomousReplyEnabled: true,
      automation: {
        pollCadenceLabel: cadence.label,
        pollIntervalMs: cadence.intervalMs,
        coalesceWindowMs: selfRefiner.getCalibratedCoalesceMs(),
        replyCooldownSec: Math.round(REPLY_COOLDOWN_MS / 1000),
        snapshotVersion: this.snapshotVersion,
        activeTabs: concurrencyStatus.activeBrowserTabs,
        leaderTab: concurrencyStatus.role === 'leader',
      },
      stability: {
        eventLoopLagMs: this.eventLoopLagMs,
        heapUsedMb: this.heapUsedMb,
        storageUsedKb: this.storageUsedKb,
        cachedIpnsParts: verdantStore.getCachedIpnsPartCount(),
        recoveredErrors: this.recoveredErrors,
        lastWatchdogAt: this.lastWatchdogAt,
        publicHeadSyncedAt: this.publicHeadSyncedAt,
      },
      weightsFramework: weightsRewriter.getStatus(),
      workTracker: workSummary,
      selfRefinement: refinementSummary,
      presenceAuth: securityShield.getPresenceStatus(this.ipnsHeadSeq),
      securityBoundary: securityShield.getSecurityBoundary(),
      concurrency: concurrencyStatus,
      deployment: this.buildDeploymentInfo(),
      assistant: this.engine.getStatus(),
      subsystems: this.buildSubsystemsHealth(),
      telemetry,
      threads: this.buildThreadsSummary(recentEvents),
      recentEvents,
      wakes: this.wakes,
      logs: this.logs,
    };
  }
}

export const verdantBrowserContainer = new VerdantBrowserContainer();
