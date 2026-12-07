/**
 * Completely Sandboxed Verdant Helper Profile Runtime
 *
 * Each helper profile provisioned from a VerdantUI join link runs as its own
 * isolated helper instance with:
 *  - Its own freshly generated P-256 identity, X25519 HPKE keypair, and Ed25519 IPNS mailbox
 *  - Its own dedicated IndexedDB database (`verdant-helper-sandbox-${profileId}`)
 *  - Its own isolated peer directory, joined Spaces/Threads, event store, artifact inspector,
 *    work tracker, ProjectStudioContextPool (empty until Spaces/Threads are joined),
 *    self-refiner, and VerdantAssistantRuntimeEngine
 *
 * Zero shared mutable runtime state across profiles.
 */

import { prismIdBindsP256Key, sameP256Key } from './wireVerify';
import { bytesToHex } from '@noble/hashes/utils.js';
import type {
  CognitiveTraceRecord,
  ContainerLogLine,
  DeploymentInfo,
  HelperApprovalStatus,
  HelperProfileSnapshot,
  JoinedSpaceSummary,
  JoinedThreadSummary,
  PeerSyncSummary,
  ThreadEventSummary,
  TransportCommSnapshot,
  VerdantTelemetrySummary,
  WakeRecord,
  WeightsFrameworkStatus,
  WitnessSummary,
  WorkItem,
} from '../types/container';
import { ClientArtifactInspector, type InspectedWitness } from './artifactInspector';
import { VerdantAssistantRuntimeEngine } from './assistantRuntime';
import {
  createSignedHelperJoinRequest,
  HELPER_AUTHORIZATION_SCHEMA,
  HELPER_REVOCATION_SCHEMA,
  normalizeAgentScopes,
  publishHelperJoinRequestToDropMailbox,
  verifyHelperAuthorization,
  verifyHelperRevocation,
  type AgentGrantScope,
  type ParseHelperInviteResult,
  type SignedHelperAuthorization,
  type SignedHelperInviteCard,
  type SignedHelperRevocation,
} from './helperOnboarding';
import {
  pollPeerMailboxDirect,
  pollPeersWithConcurrency,
  publishIpnsRecordReliable,
  walkPrevChain,
  type PeerMailboxPollResult,
} from './ipnsTransport';
import { ProjectStudioContextPool } from './projectStudioContexts';
import { evaluateEventBatch } from './relevanceGate';
import { wholeSpaceRewriter } from './wholeSpaceRewriter';
import { classifyHelperMessage, composeHelperReply, composeTaskReply, type HelperSelfState } from './helperReplies';
import { RUNTIME_PARAMS, RUNTIME_META } from './runtimeConfig';
import { securityShield } from './securityShield';
import { TelemetrySelfRefiner } from './selfRefiner';
import { VerdantClientStore } from './verdantStore';
import {
  base64UrlToBytes,
  buildSignedVerdantThreadEvent,
  buildSubstrateProfilePayload,
  bytesToBase64Url,
  generateLocalVerdantKeyBundle,
  openVerdantEncryptedChat,
  publishVerdantEnvelopeToIpns,
  randomBytes,
  sealVerdantEncryptedChat,
  verifyVerdantThreadEventSignature,
  type EcP256PublicJwk,
  type VerdantKeyBundle,
} from './verdantWireCrypto';
import { AutonomousWorkTracker } from './workTracker';

const textEncoder = new TextEncoder();
const PROFILE_BUNDLE_KV_KEY = 'sandbox_profile_bundle_v1';
const PENDING_POLL_MS = RUNTIME_PARAMS.pollPendingMs;
const LINKED_POLL_MS = RUNTIME_PARAMS.pollLinkedMs;
const MAX_LOGS = RUNTIME_PARAMS.maxLogs;
const MAX_WAKES = RUNTIME_PARAMS.maxWakes;
const SEEN_WALK_VERSION = RUNTIME_PARAMS.seenWalkVersion;
const MAX_PENDING_REDELIVERIES = RUNTIME_PARAMS.maxPendingRedeliveries;
/** How long a reply keeps waiting for missing members' keys. */
const REDELIVERY_WINDOW_MS = RUNTIME_PARAMS.redeliveryWindowMs;
const PROFILE_LOOKUP_COOLDOWN_MS = RUNTIME_PARAMS.profileLookupCooldownMs;
/** Longest a poll cycle may run before the next one starts regardless. */
const POLL_CYCLE_BUDGET_MS = RUNTIME_PARAMS.pollCycleBudgetMs;
/** Envelopes issued this long before the invite are outside a helper's history (clock skew allowance). */
const HISTORY_SKEW_MS = RUNTIME_PARAMS.historySkewMs;

type PutIpnsRecordFn = (
  ipnsName: string,
  recordBytes: Uint8Array,
) => Promise<{ ok: boolean; status: number }>;

interface SerializedKeyBundle {
  prismId: string;
  label: string;
  ipnsMailbox: string;
  ed25519PrivateKeyB64: string;
  ed25519PublicKeyB64: string;
  hpkePrivateKeyB64: string;
  hpkePublicKeyB64: string;
  p256PrivateKeyB64: string;
  publicKeyJwk: EcP256PublicJwk;
}

interface SandboxedPeerState {
  prismId: string;
  label: string;
  ipnsMailbox: string;
  hpkePublicKey?: string;
  /** True when the label came from the owner's roster (VerdantUI's contact name), which wins. */
  labelFromRoster?: boolean;
  /** When the owner's roster first named this member to the helper (its history before is not ours). */
  memberSince?: string;
  active: boolean;
  lastHeadSeq: number;
  lastSeenAt: string | null;
  eventCount: number;
}

interface PendingRedelivery {
  threadId: string;
  event: ReturnType<typeof buildSignedVerdantThreadEvent>;
  sealedTo: string[];
  missing: string[];
  createdAt: string;
}

interface PersistedProfileBundle {
  profileId: string;
  createdAt: string;
  keys: SerializedKeyBundle;
  invite: SignedHelperInviteCard;
  approvalStatus: HelperApprovalStatus;
  approvalNote: string;
  joinRequestId: string | null;
  joinRequestSentAt: string | null;
  authorizationGrantId: string | null;
  authorizedAt: string | null;
  revokedAt: string | null;
  revocationReason: string | null;
  scopes: AgentGrantScope[];
  ipnsHeadSeq: number;
  publishedCount: number;
  decryptedCount: number;
  joinedSpaces: JoinedSpaceSummary[];
  joinedThreads: JoinedThreadSummary[];
  threadParticipants?: Record<string, string[]>;
  peers: SandboxedPeerState[];
  revokedPrismIds: string[];
  seenEnvelopeIds: string[];
  pendingRedeliveries?: PendingRedelivery[];
  /** 2 once seen ids come only from walks that reached a known boundary (older ids could hide history). */
  seenWalkVersion?: number;
  pendingJoinDropRecordB64?: string | null;
  prevEnvelopeRaw?: {
    seq: number;
    id: string;
    digest: string;
    rawJsonB64: string;
  } | null;
}

function serializeKeyBundle(keys: VerdantKeyBundle): SerializedKeyBundle {
  return {
    prismId: keys.prismId,
    label: keys.label,
    ipnsMailbox: keys.ipnsMailbox,
    ed25519PrivateKeyB64: bytesToBase64Url(keys.ed25519PrivateKey),
    ed25519PublicKeyB64: bytesToBase64Url(keys.ed25519PublicKey),
    hpkePrivateKeyB64: bytesToBase64Url(keys.hpkePrivateKey),
    hpkePublicKeyB64: keys.hpkePublicKeyB64,
    p256PrivateKeyB64: bytesToBase64Url(keys.p256PrivateKey),
    publicKeyJwk: keys.publicKeyJwk,
  };
}

function deserializeKeyBundle(raw: SerializedKeyBundle): VerdantKeyBundle {
  return {
    prismId: raw.prismId,
    label: raw.label,
    ipnsMailbox: raw.ipnsMailbox,
    ed25519PrivateKey: base64UrlToBytes(raw.ed25519PrivateKeyB64),
    ed25519PublicKey: base64UrlToBytes(raw.ed25519PublicKeyB64),
    hpkePrivateKey: base64UrlToBytes(raw.hpkePrivateKeyB64),
    hpkePublicKeyB64: raw.hpkePublicKeyB64,
    p256PrivateKey: base64UrlToBytes(raw.p256PrivateKeyB64),
    publicKeyJwk: raw.publicKeyJwk,
  };
}

function sanitizeProfileLabel(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36);
  return cleaned || 'verdant-helper';
}

export interface SandboxedProfileOptions {
  autoStartPolling?: boolean;
  putRecord?: PutIpnsRecordFn;
  onChange?: () => void;
}

export class SandboxedProfileRuntime {
  readonly profileId: string;
  readonly sandboxDbName: string;
  readonly store: VerdantClientStore;
  readonly keys: VerdantKeyBundle;
  readonly invite: SignedHelperInviteCard;
  readonly workTracker: AutonomousWorkTracker;
  readonly inspector: ClientArtifactInspector;
  readonly projectContexts: ProjectStudioContextPool;
  readonly refiner: TelemetrySelfRefiner;
  readonly assistantEngine: VerdantAssistantRuntimeEngine;

  private readonly createdAt: string;
  private readonly putRecord: PutIpnsRecordFn;
  private onChange?: () => void;

  private approvalStatus: HelperApprovalStatus;
  private approvalNote: string;
  private joinRequestId: string | null;
  private joinRequestSentAt: string | null;
  private authorizationGrantId: string | null;
  private authorizedAt: string | null;
  private revokedAt: string | null;
  private revocationReason: string | null;
  private scopes: AgentGrantScope[];

  private readonly peersById = new Map<string, SandboxedPeerState>();
  private readonly spacesById = new Map<string, JoinedSpaceSummary>();
  private readonly threadsById = new Map<string, JoinedThreadSummary>();
  private readonly threadParticipants = new Map<string, Set<string>>();
  private readonly seenEnvelopeIds = new Set<string>();
  /** HB-6: replies still owed to roster members whose keys were missing when they were sent. */
  private pendingRedeliveries: PendingRedelivery[] = [];
  /** When each member's profile was last looked up (lookups are rate limited). */
  private readonly profileLookupAt = new Map<string, number>();
  /** Poll attempts per peer head whose history walk hit an unreadable link. */
  private readonly unreadableWalks = new Map<string, number>();
  private readonly handledEventIds = new Set<string>();
  private readonly revokedPrismIds = new Set<string>();

  private wakes: WakeRecord[] = [];
  private recentCognitiveTraces: CognitiveTraceRecord[] = [];
  private logs: ContainerLogLine[] = [];
  private logSeq = 0;

  private ipnsHeadSeq = 0;
  private publishedCount = 0;
  private decryptedCount = 0;
  private pollCycleCount = 0;
  private lastPollAt: string | null = null;
  private lastOwnerReadNote = '';
  private nextPollAt: string | null = null;
  private prevEnvelopeRaw: {
    seq: number;
    id: string;
    digest: string;
    rawJsonBytes: Uint8Array;
  } | null = null;
  private pendingJoinDropRecordB64: string | null = null;

  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private pollInFlight = false;
  /** What the current poll cycle is doing, so a stall can say where it is. */
  private lastProgressAt = Date.now();
  private pollStageValue = 'idle';
  /** Setting the stage is progress: a cycle is stalled only when nothing has advanced for a cycle budget. */
  private get pollStage(): string {
    return this.pollStageValue;
  }
  private set pollStage(stage: string) {
    this.pollStageValue = stage;
    this.lastProgressAt = Date.now();
  }
  private disposed = false;

  private constructor(params: {
    profileId: string;
    createdAt: string;
    store: VerdantClientStore;
    keys: VerdantKeyBundle;
    invite: SignedHelperInviteCard;
    approvalStatus: HelperApprovalStatus;
    approvalNote: string;
    joinRequestId: string | null;
    joinRequestSentAt: string | null;
    authorizationGrantId: string | null;
    authorizedAt: string | null;
    revokedAt: string | null;
    revocationReason: string | null;
    scopes: AgentGrantScope[];
    putRecord: PutIpnsRecordFn;
    onChange?: () => void;
  }) {
    this.profileId = params.profileId;
    this.sandboxDbName = params.store.getDbName();
    this.createdAt = params.createdAt;
    this.store = params.store;
    this.keys = params.keys;
    this.invite = params.invite;
    this.approvalStatus = params.approvalStatus;
    this.approvalNote = params.approvalNote;
    this.joinRequestId = params.joinRequestId;
    this.joinRequestSentAt = params.joinRequestSentAt;
    this.authorizationGrantId = params.authorizationGrantId;
    this.authorizedAt = params.authorizedAt;
    this.revokedAt = params.revokedAt;
    this.revocationReason = params.revocationReason;
    this.scopes = params.scopes;
    this.putRecord = params.putRecord;
    this.onChange = params.onChange;

    this.workTracker = new AutonomousWorkTracker(params.keys.label);
    this.inspector = new ClientArtifactInspector();
    this.projectContexts = new ProjectStudioContextPool({
      syncGlobalWeights: false,
    });
    this.refiner = new TelemetrySelfRefiner();
    this.assistantEngine = new VerdantAssistantRuntimeEngine();

    // Seed ONLY the inviting owner from the verified invite card (zero hardcoded team peers)
    this.peersById.set(params.invite.ownerPrismId, {
      prismId: params.invite.ownerPrismId,
      label: params.invite.ownerPrismId.replace(/^prism:/, '').slice(0, 20),
      ipnsMailbox: params.invite.ownerIpnsMailbox,
      hpkePublicKey: params.invite.ownerHpkePublicKey,
      active: false,
      lastHeadSeq: 0,
      lastSeenAt: null,
      eventCount: 0,
    });
  }

  /**
   * Provisions a brand-new completely sandboxed helper profile from a verified VerdantUI
   * join link, signs & publishes `verdant/helper-join-request/1` to the owner's drop mailbox,
   * announces its substrate profile on its own IPNS mailbox, and starts isolated polling.
   */
  static async createFromInvite(
    parsed: Extract<ParseHelperInviteResult, { ok: true }>,
    options: SandboxedProfileOptions = {},
  ): Promise<SandboxedProfileRuntime> {
    const card = parsed.payload.card;
    const profileId = `prof-${bytesToHex(randomBytes(6))}`;
    const sandboxDbName = `verdant-helper-sandbox-${profileId}`;
    const store = new VerdantClientStore(sandboxDbName);
    await store.init();

    const safeLabel = sanitizeProfileLabel(card.label || 'verdant-helper');
    const keys = generateLocalVerdantKeyBundle(safeLabel);
    const scopes = normalizeAgentScopes(card.scopes);
    const putRecord = options.putRecord ?? publishIpnsRecordReliable;
    const nowIso = new Date().toISOString();

    const joinRequest = createSignedHelperJoinRequest({
      invite: card,
      helperKeys: keys,
      label: card.label?.trim() || safeLabel,
    });

    const runtime = new SandboxedProfileRuntime({
      profileId,
      createdAt: nowIso,
      store,
      keys,
      invite: card,
      approvalStatus: 'provisioning',
      approvalNote: 'Dispatching signed helper join request to human owner in VerdantUI…',
      joinRequestId: joinRequest.requestId,
      joinRequestSentAt: null,
      authorizationGrantId: null,
      authorizedAt: null,
      revokedAt: null,
      revocationReason: null,
      scopes,
      putRecord,
      onChange: options.onChange,
    });

    runtime.addLog(
      'info',
      'studio',
      `Provisioned isolated sandbox ${sandboxDbName} for ${keys.label} (${keys.prismId})`,
      `Invite ${card.inviteId} from owner ${card.ownerPrismId}`,
    );

    // Step 5/6: Publish signed `verdant/helper-join-request/1` to the invite's one-time drop mailbox
    const dropRes = await publishHelperJoinRequestToDropMailbox({
      invite: card,
      joinDropEd25519Seed: parsed.joinDropEd25519Seed,
      helperKeys: keys,
      joinRequest,
      putRecord,
    });

    if (dropRes.ok) {
      runtime.approvalStatus = 'pending-approval';
      runtime.joinRequestSentAt = new Date().toISOString();
      runtime.pendingJoinDropRecordB64 = null;
      runtime.approvalNote = `Join request ${joinRequest.requestId} delivered to owner's VerdantUI approval inbox. Approve it in VerdantUI to link this helper.`;
      runtime.addLog(
        'publish',
        'ipns',
        `Sent signed helper join request ${joinRequest.requestId} to drop mailbox ${card.joinDropIpnsName.slice(0, 18)}…`,
        `Envelope ${dropRes.envelopeId} · awaiting owner approval`,
      );
    } else {
      runtime.approvalStatus = 'join-failed';
      runtime.pendingJoinDropRecordB64 = bytesToBase64Url(dropRes.signedRecordBytes);
      runtime.approvalNote = `Join request signed (${joinRequest.requestId}), but IPNS drop mailbox PUT returned HTTP ${dropRes.status}. Automatic retry queued on next poll.`;
      runtime.addLog(
        'warn',
        'ipns',
        `Join drop mailbox publish returned HTTP ${dropRes.status} — queued signed record for automatic retry`,
        dropRes.error ?? 'Delegated IPNS router unavailable',
      );
    }

    // Also publish this helper's own substrate profile so VerdantUI/peers can read its HPKE key
    const profileAnnounce = await publishVerdantEnvelopeToIpns({
      keys,
      payloadKind: 'catalog-pin',
      destinationKeyId: card.ownerPrismId,
      relayPayload: buildSubstrateProfilePayload(keys),
      sequence: 1,
      putRecord,
    });
    if (profileAnnounce.ok) {
      runtime.ipnsHeadSeq = 1;
      runtime.publishedCount = 1;
      runtime.prevEnvelopeRaw = {
        seq: 1,
        id: profileAnnounce.envelope.id,
        digest: profileAnnounce.envelope.digest,
        rawJsonBytes: textEncoder.encode(JSON.stringify(profileAnnounce.envelope)),
      };
      runtime.addLog(
        'publish',
        'webcrypto',
        `Announced isolated substrate profile on ${keys.ipnsMailbox.slice(0, 18)}…`,
        `HPKE ${keys.hpkePublicKeyB64.slice(0, 14)}…`,
      );
    }

    // Saving is best effort: a browser that stalls or refuses storage must not hold the join.
    await Promise.race([
      runtime.persistState().catch(() => undefined),
      new Promise<void>((resolve) => setTimeout(resolve, RUNTIME_PARAMS.persistTimeoutMs)),
    ]);

    if (options.autoStartPolling !== false) {
      runtime.startPolling();
    }

    return runtime;
  }

  /**
   * Resumes a previously created sandboxed helper profile from its isolated IndexedDB.
   */
  static async resumeFromSandbox(
    profileId: string,
    options: SandboxedProfileOptions = {},
  ): Promise<SandboxedProfileRuntime | null> {
    const sandboxDbName = `verdant-helper-sandbox-${profileId}`;
    const store = new VerdantClientStore(sandboxDbName);
    await store.init();

    let saved = await store.getKv<PersistedProfileBundle>(PROFILE_BUNDLE_KV_KEY);
    if (!saved) {
      try {
        const raw = globalThis.localStorage?.getItem(`verdant-x:profile:${profileId}`);
        saved = raw ? (JSON.parse(raw) as PersistedProfileBundle) : null;
      } catch {
        saved = null;
      }
    }
    if (!saved || !saved.keys || !saved.invite) {
      return null;
    }

    const keys = deserializeKeyBundle(saved.keys);
    const runtime = new SandboxedProfileRuntime({
      profileId: saved.profileId,
      createdAt: saved.createdAt,
      store,
      keys,
      invite: saved.invite,
      approvalStatus: saved.approvalStatus,
      approvalNote: saved.approvalNote,
      joinRequestId: saved.joinRequestId,
      joinRequestSentAt: saved.joinRequestSentAt,
      authorizationGrantId: saved.authorizationGrantId,
      authorizedAt: saved.authorizedAt,
      revokedAt: saved.revokedAt,
      revocationReason: saved.revocationReason,
      scopes: normalizeAgentScopes(saved.scopes),
      putRecord: options.putRecord ?? publishIpnsRecordReliable,
      onChange: options.onChange,
    });

    if (runtime.approvalStatus === 'provisioning') {
      // The page closed before the join request reached the router, and the one-time drop key is not
      // stored. Say so instead of waiting forever; entering the same link again replaces this profile.
      runtime.approvalStatus = 'join-failed';
      runtime.approvalNote =
        'The join request was never delivered (the page closed or the router did not answer). Enter the join link again to retry.';
    }
    runtime.ipnsHeadSeq = saved.ipnsHeadSeq ?? 0;
    runtime.publishedCount = saved.publishedCount ?? 0;
    runtime.decryptedCount = saved.decryptedCount ?? 0;
    runtime.pendingJoinDropRecordB64 = saved.pendingJoinDropRecordB64 ?? null;
    if (saved.prevEnvelopeRaw?.rawJsonB64) {
      runtime.prevEnvelopeRaw = {
        seq: saved.prevEnvelopeRaw.seq,
        id: saved.prevEnvelopeRaw.id,
        digest: saved.prevEnvelopeRaw.digest,
        rawJsonBytes: base64UrlToBytes(saved.prevEnvelopeRaw.rawJsonB64),
      };
    }

    for (const sp of saved.joinedSpaces ?? []) {
      runtime.spacesById.set(sp.spaceId, sp);
    }
    for (const thr of saved.joinedThreads ?? []) {
      runtime.threadsById.set(thr.id, thr);
    }
    if (saved.threadParticipants && typeof saved.threadParticipants === 'object') {
      for (const [thrId, memberIds] of Object.entries(saved.threadParticipants)) {
        if (Array.isArray(memberIds) && memberIds.length > 0) {
          runtime.threadParticipants.set(
            thrId,
            new Set(memberIds.filter((id): id is string => typeof id === 'string' && id.length > 0)),
          );
        }
      }
    }
    for (const peer of saved.peers ?? []) {
      runtime.peersById.set(peer.prismId, peer);
    }
    for (const rev of saved.revokedPrismIds ?? []) {
      runtime.revokedPrismIds.add(rev);
    }
    // Ids saved by a build whose walk stopped at a fixed depth may mark newer envelopes as
    // processed while older ones (an approval) were never read: drop them and walk again.
    runtime.pendingRedeliveries = saved.pendingRedeliveries ?? [];
    if (saved.seenWalkVersion === SEEN_WALK_VERSION) {
      for (const envId of saved.seenEnvelopeIds ?? []) {
        runtime.seenEnvelopeIds.add(envId);
      }
    }

    const rtState = await store.loadRuntimeState();
    if (rtState) {
      for (const id of rtState.handledEventIds ?? []) runtime.handledEventIds.add(id);
      runtime.wakes = (rtState.wakes ?? []).slice(0, MAX_WAKES);
      runtime.recentCognitiveTraces = runtime.wakes
        .map((w) => w.cognitiveTrace)
        .filter((t): t is CognitiveTraceRecord => Boolean(t))
        .slice(0, 20);
      runtime.assistantEngine.hydrateMetrics(rtState.metrics);
      runtime.workTracker.hydrate(rtState.workItems);
      runtime.inspector.hydrate(rtState.witnesses);
      runtime.projectContexts.hydrate(rtState.projectContexts);
      runtime.refiner.hydrateAndReplay(rtState.refinement);
    }

    const allEvents = store.getAllEventsSync();
    if (allEvents.length > 0) {
      await runtime.inspector.ingestFromEvents(allEvents);
      runtime.projectContexts.refreshFromEvents(allEvents);
    }

    runtime.addLog(
      'info',
      'container',
      `Resumed isolated sandbox ${sandboxDbName} (${runtime.approvalStatus})`,
      `${runtime.spacesById.size} Space(s) · ${runtime.threadsById.size} thread(s)`,
    );

    if (options.autoStartPolling !== false && runtime.approvalStatus !== 'revoked') {
      runtime.startPolling();
    }

    return runtime;
  }

  /** True when the join request never reached the router and cannot be retried without the link. */
  needsRejoin(): boolean {
    return this.approvalStatus === 'join-failed' && !this.pendingJoinDropRecordB64;
  }

  /** Stops this profile and deletes its sandbox database. */
  async destroySandbox(): Promise<void> {
    this.dispose();
    try {
      globalThis.localStorage?.removeItem(`verdant-x:profile:${this.profileId}`);
    } catch {
      // best effort
    }
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase(`verdant-helper-sandbox-${this.profileId}`);
      req.onsuccess = req.onerror = req.onblocked = () => resolve();
    });
  }

  setChangeListener(listener?: () => void): void {
    this.onChange = listener;
  }

  getApprovalStatus(): HelperApprovalStatus {
    return this.approvalStatus;
  }

  private emitChange(): void {
    this.onChange?.();
  }

  private addLog(
    level: ContainerLogLine['level'],
    source: ContainerLogLine['source'],
    message: string,
    detail?: string,
    projectContextId?: string,
  ): void {
    this.logSeq += 1;
    this.logs.unshift({
      id: `${this.profileId}-log-${this.logSeq}`,
      at: new Date().toISOString(),
      level,
      source,
      projectContextId,
      message: securityShield.redactSensitiveText(message),
      detail: detail ? securityShield.redactSensitiveText(detail) : undefined,
    });
    if (this.logs.length > MAX_LOGS) {
      this.logs.length = MAX_LOGS;
    }
  }

  private async persistState(): Promise<void> {
    const bundle: PersistedProfileBundle = {
      profileId: this.profileId,
      createdAt: this.createdAt,
      keys: serializeKeyBundle(this.keys),
      invite: this.invite,
      approvalStatus: this.approvalStatus,
      approvalNote: this.approvalNote,
      joinRequestId: this.joinRequestId,
      joinRequestSentAt: this.joinRequestSentAt,
      authorizationGrantId: this.authorizationGrantId,
      authorizedAt: this.authorizedAt,
      revokedAt: this.revokedAt,
      revocationReason: this.revocationReason,
      scopes: [...this.scopes],
      ipnsHeadSeq: this.ipnsHeadSeq,
      publishedCount: this.publishedCount,
      decryptedCount: this.decryptedCount,
      joinedSpaces: [...this.spacesById.values()],
      joinedThreads: [...this.threadsById.values()],
      threadParticipants: Object.fromEntries(
        [...this.threadParticipants.entries()].map(([thrId, set]) => [thrId, [...set]]),
      ),
      peers: [...this.peersById.values()],
      revokedPrismIds: [...this.revokedPrismIds],
      seenEnvelopeIds: [...this.seenEnvelopeIds].slice(-RUNTIME_PARAMS.maxSeenEnvelopeIds),
      seenWalkVersion: SEEN_WALK_VERSION,
      pendingRedeliveries: this.pendingRedeliveries,
      pendingJoinDropRecordB64: this.pendingJoinDropRecordB64,
      prevEnvelopeRaw: this.prevEnvelopeRaw
        ? {
            seq: this.prevEnvelopeRaw.seq,
            id: this.prevEnvelopeRaw.id,
            digest: this.prevEnvelopeRaw.digest,
            rawJsonB64: bytesToBase64Url(this.prevEnvelopeRaw.rawJsonBytes),
          }
        : null,
    };
    // A second copy of the small profile bundle (keys, invite, status), so a store that refuses or
    // loses writes never loses the helper's identity.
    try {
      globalThis.localStorage?.setItem(`verdant-x:profile:${this.profileId}`, JSON.stringify(bundle));
    } catch {
      // best effort
    }
    await this.store.setKv(PROFILE_BUNDLE_KV_KEY, bundle);
    await this.store.saveRuntimeState({
      handledEventIds: [...this.handledEventIds],
      wakes: this.wakes.slice(0, MAX_WAKES),
      metrics: this.assistantEngine.getMetrics(),
      workItems: this.workTracker.serialize(),
      witnesses: this.inspector.serialize(),
      projectContexts: this.projectContexts.getAll(),
      refinement: this.refiner.serialize(),
    });
  }

  startPolling(): void {
    if (this.disposed || this.approvalStatus === 'revoked') return;
    if (this.pollTimer) return;
    this.scheduleNextPoll(1_200);
  }

  stopPolling(): void {
    if (this.pollTimer) {
      clearTimeout(this.pollTimer);
      this.pollTimer = null;
    }
    this.nextPollAt = null;
  }

  dispose(): void {
    this.disposed = true;
    this.stopPolling();
  }

  private scheduleNextPoll(delayMs: number): void {
    if (this.disposed || this.approvalStatus === 'revoked') return;
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.nextPollAt = new Date(Date.now() + delayMs).toISOString();
    this.pollTimer = setTimeout(() => {
      this.pollTimer = null;
      void this.runPollCycle().finally(() => {
        if (!this.disposed && this.approvalStatus !== 'revoked') {
          const nextDelay =
            this.approvalStatus === 'linked' ? LINKED_POLL_MS : PENDING_POLL_MS;
          this.scheduleNextPoll(nextDelay);
        }
      });
    }, delayMs);
  }

  /**
   * Executes one completely isolated IPNS poll cycle for this profile:
   *  - Always polls the inviting human owner's mailbox (`ownerIpnsMailbox`) for approvals,
   *    revocations, and new Space/Thread invitations.
   *  - Once `linked`, also polls all peers discovered in joined Threads/Spaces.
   */
  async runPollCycle(): Promise<void> {
    if (this.disposed || this.pollInFlight || this.approvalStatus === 'revoked') return;
    this.pollInFlight = true;
    this.pollCycleCount += 1;
    this.lastPollAt = new Date().toISOString();
    this.pollStage = 'starting';
    this.emitChange();
    const cycle = this.pollCycleCount;
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      // A cycle may never hold polling hostage: a storage call or fetch that never settles in a
      // busy browser is reported with the step it stalled in, and the next cycle runs anyway.
      // A cycle that is still advancing (a long history walk reading one envelope after another)
      // is not stalled, so a slow walk is never abandoned and restarted by the next cycle.
      this.lastProgressAt = Date.now();
      const outcome = await Promise.race([
        this.pollCycleBody().then(() => 'done' as const),
        new Promise<'stalled'>((resolve) => {
          const check = () => {
            const idleMs = Date.now() - this.lastProgressAt;
            if (idleMs >= POLL_CYCLE_BUDGET_MS) resolve('stalled');
            else timer = setTimeout(check, POLL_CYCLE_BUDGET_MS - idleMs);
          };
          timer = setTimeout(check, POLL_CYCLE_BUDGET_MS);
        }),
      ]);
      if (outcome === 'stalled') {
        this.addLog('warn', 'ipns', `Poll cycle #${cycle} stalled while ${this.pollStage}; continuing with the next cycle`);
        this.emitChange();
      }
    } finally {
      if (timer) clearTimeout(timer);
      this.pollInFlight = false;
    }
  }

  private async pollCycleBody(): Promise<void> {
    try {
      let stateMutated = false;

      // Self-heal transient join-drop publish failure without ever storing the raw drop private key
      if (this.approvalStatus === 'join-failed' && this.pendingJoinDropRecordB64) {
        const retryBytes = base64UrlToBytes(this.pendingJoinDropRecordB64);
        const retryRes = await this.putRecord(this.invite.joinDropIpnsName, retryBytes);
        if (retryRes.ok) {
          this.approvalStatus = 'pending-approval';
          this.joinRequestSentAt = new Date().toISOString();
          this.pendingJoinDropRecordB64 = null;
          this.approvalNote = `Join request ${this.joinRequestId ?? ''} delivered on retry to owner's VerdantUI approval inbox. Approve it in VerdantUI to link this helper.`;
          this.addLog(
            'publish',
            'ipns',
            `Retry succeeded: delivered signed helper join request to ${this.invite.joinDropIpnsName.slice(0, 18)}…`,
          );
          stateMutated = true;
        }
      }

      // Self-heal initial substrate profile announcement if IPNS router was offline during provisioning
      if (this.ipnsHeadSeq === 0) {
        const announce = await publishVerdantEnvelopeToIpns({
          keys: this.keys,
          payloadKind: 'catalog-pin',
          destinationKeyId: this.invite.ownerPrismId,
          relayPayload: buildSubstrateProfilePayload(this.keys),
          sequence: 1,
          putRecord: this.putRecord,
        });
        if (announce.ok) {
          this.ipnsHeadSeq = 1;
          this.publishedCount += 1;
          this.prevEnvelopeRaw = {
            seq: 1,
            id: announce.envelope.id,
            digest: announce.envelope.digest,
            rawJsonBytes: textEncoder.encode(JSON.stringify(announce.envelope)),
          };
          this.addLog(
            'publish',
            'webcrypto',
            `Announced isolated substrate profile on ${this.keys.ipnsMailbox.slice(0, 18)}…`,
          );
          stateMutated = true;
        }
      }

      const ownerPeer = this.peersById.get(this.invite.ownerPrismId);
      const pollTargets: Array<{
        prismId: string;
        label: string;
        ipnsMailbox: string;
        pinnedKey?: { x?: string; y?: string };
      }> = [];

      if (ownerPeer) {
        pollTargets.push({
          prismId: ownerPeer.prismId,
          label: ownerPeer.label,
          ipnsMailbox: ownerPeer.ipnsMailbox,
          // The owner is pinned to the P-256 key in the signed invite, never to a key it announces.
          pinnedKey: this.invite.ownerPublicKeyJwk,
        });
      }

      if (this.approvalStatus === 'linked') {
        for (const peer of this.peersById.values()) {
          if (peer.prismId === this.invite.ownerPrismId || peer.prismId === this.keys.prismId) {
            continue;
          }
          if (peer.ipnsMailbox) {
            pollTargets.push({
              prismId: peer.prismId,
              label: peer.label,
              ipnsMailbox: peer.ipnsMailbox,
            });
          }
        }
      }

      this.pollStage = 'reading mailbox heads';
      const results: PeerMailboxPollResult[] =
        pollTargets.length === 1
          ? [await pollPeerMailboxDirect(pollTargets[0], this.store)]
          : await pollPeersWithConcurrency(pollTargets, 3, this.store);

      for (const headRes of results) {
        const peerState = this.peersById.get(headRes.peerPrismId);
        if (headRes.peerPrismId === this.invite.ownerPrismId) {
          // Say what reading the owner's mailbox gave, once per change, so a stalled approval is explained.
          const note = headRes.ok && headRes.envelope
            ? `Owner mailbox read: head seq ${headRes.envelope.sequence}`
            : `Owner mailbox not read: ${headRes.error ?? 'no record'}`;
          if (note !== this.lastOwnerReadNote) {
            this.lastOwnerReadNote = note;
            this.addLog(headRes.ok ? 'info' : 'warn', 'ipns', note, this.invite.ownerIpnsMailbox);
          }
        }
        if (!headRes.ok || !headRes.envelope) continue;

        if (peerState) {
          peerState.active = true;
          peerState.lastSeenAt = headRes.envelope.issuedAt || new Date().toISOString();
          peerState.lastHeadSeq = Math.max(peerState.lastHeadSeq, headRes.envelope.sequence);
        }

        // Walk the `prev` chain back to the last envelope already processed (or to the invite,
        // for a new helper), oldest-first, so an approval stays reachable however many
        // messages follow it. Nothing older than the head is marked processed until the walk
        // reaches that point.
        this.pollStage = `reading ${headRes.peerLabel}'s history`;
        const walk: { chain: PeerMailboxPollResult[]; end: string } = await walkPrevChain(headRes, this.seenEnvelopeIds, {
          maxDepth: RUNTIME_PARAMS.prevWalkMaxDepth,
          notBeforeMs: this.historyWindowStartMs(headRes.peerPrismId),
          store: this.store,
          onProgress: () => {
            this.lastProgressAt = Date.now();
          },
        });
        const walkKey = `${headRes.peerPrismId}:${headRes.envelope.envelopeId}`;
        if (walk.end === 'unreadable') {
          const attempts = (this.unreadableWalks.get(walkKey) ?? 0) + 1;
          this.unreadableWalks.set(walkKey, attempts);
          if (attempts < RUNTIME_PARAMS.prevWalkRetries) {
            // The head is applied now (a revocation is never delayed); the older history is read
            // again next cycle, before anything older than the head counts as processed.
            this.addLog('warn', 'ipns', `History of ${headRes.peerLabel} not fully read; retrying`, `attempt ${attempts}`);
            walk.chain = [];
          } else {
            this.addLog('warn', 'ipns', `History of ${headRes.peerLabel} partly unreadable; reading what was reached`, `${walk.chain.length} envelopes`);
            this.unreadableWalks.delete(walkKey);
          }
        } else {
          this.unreadableWalks.delete(walkKey);
          if (walk.end === 'depth') {
            this.addLog('warn', 'ipns', `History of ${headRes.peerLabel} exceeds the walk bound`, `${walk.chain.length} envelopes read`);
          }
        }
        const orderedResults = [...walk.chain, headRes];
        this.pollStage = `applying ${orderedResults.length} envelope(s) from ${headRes.peerLabel}`;

        for (const item of orderedResults) {
          const envId = item.envelope?.envelopeId;
          if (!envId || this.seenEnvelopeIds.has(envId)) continue;
          this.seenEnvelopeIds.add(envId);

          if (item.relayPayload) {
            const changed = await this.ingestRelayPayloadFromPeer({
              peerPrismId: item.peerPrismId,
              peerLabel: item.peerLabel,
              relayPayload: item.relayPayload,
              envelopeId: envId,
            });
            if (changed) stateMutated = true;
          }
        }
      }

      if (this.approvalStatus === 'linked' && this.pendingRedeliveries.length > 0) {
        this.pollStage = 'looking up members\' keys';
        if (await this.advanceRedeliveries()) stateMutated = true;
      }

      if (stateMutated) {
        this.pollStage = 'saving state';
        await this.persistState();
      }
      this.pollStage = 'idle';
      this.emitChange();
    } catch (err) {
      this.addLog(
        'warn',
        'ipns',
        `Isolated poll cycle failed while ${this.pollStage}`,
        err instanceof Error ? err.message : String(err),
      );
      this.pollStage = 'idle';
      this.emitChange();
    }
  }

  /** A helper's history starts at its invite: nothing issued before it can be addressed to it. */
  private historyWindowStartMs(peerPrismId?: string): number | undefined {
    const issued = Date.parse(this.invite.issuedAt);
    const since = peerPrismId && peerPrismId !== this.invite.ownerPrismId
      ? Date.parse(this.peersById.get(peerPrismId)?.memberSince ?? '')
      : NaN;
    // A member's history counts from when the roster named it to this helper (HB-9: no long
    // walks through traffic that was never sealed to the helper).
    const start = Number.isFinite(since) ? Math.max(since, issued) : issued;
    return Number.isFinite(start) ? start - HISTORY_SKEW_MS : undefined;
  }

  /**
   * Processes a single decoded relay payload from a peer envelope inside this profile's sandbox.
   * Handles helper authorization, revocation, substrate profiles, and HPKE-encrypted Spaces/Threads.
   */
  async ingestRelayPayloadFromPeer(params: {
    peerPrismId: string;
    peerLabel: string;
    relayPayload: Record<string, unknown>;
    envelopeId?: string;
  }): Promise<boolean> {
    const payload = params.relayPayload;
    let mutated = false;

    // 1 & 2. Cryptographic Revocation (dominates all access!) and Owner Approval
    const controlOutcome = this.applyHelperControlPayload(payload);
    if (controlOutcome.revokedSelf) {
      await this.persistState();
      this.emitChange();
      return true;
    }
    if (controlOutcome.mutated) mutated = true;

    // 3. Substrate profile announcements (`verdant/substrate-profile/1`)
    const profileObj =
      payload.type === 'verdant/substrate-profile/1' && payload.profile && typeof payload.profile === 'object'
        ? (payload.profile as Record<string, unknown>)
        : null;
    if (profileObj) {
      this.upsertPeerFromRecord(profileObj, params.peerPrismId);
      mutated = true;
    }

    // 4. HPKE-sealed coordination (`verdant/encrypted-chat/1`)
    const isEncryptedChat =
      payload.type === 'verdant/encrypted-chat/1' ||
      payload.schema === 'verdant/encrypted-chat/1' ||
      Boolean(payload.sealedChat && typeof payload.sealedChat === 'object');

    if (isEncryptedChat) {
      if (this.approvalStatus === 'revoked') {
        return mutated;
      }
      const sealedMeta =
        payload.sealedChat && typeof payload.sealedChat === 'object'
          ? (payload.sealedChat as Record<string, unknown>)
          : payload;
      if (typeof sealedMeta.senderPrismId === 'string' && sealedMeta.senderPrismId !== params.peerPrismId) {
        this.addLog(
          'warn',
          'webcrypto',
          `Dropped sealed chat claiming sender ${sealedMeta.senderPrismId} inside ${params.peerPrismId}'s envelope`,
        );
        return mutated;
      }
      const decrypted = openVerdantEncryptedChat({
        sealedChat: payload,
        recipientPrismId: this.keys.prismId,
        recipientPrivateKey: this.keys.hpkePrivateKey,
      });
      if (decrypted) {
        this.decryptedCount += 1;
        const innerMutated = await this.handleDecryptedStitchPayload(
          decrypted,
          params.peerPrismId,
          params.peerLabel,
        );
        if (innerMutated) mutated = true;
      }
    }

    if (mutated) {
      await this.persistState();
      this.emitChange();
    }
    return mutated;
  }

  /**
   * Adds or updates a peer from a record learned off the network. Who said it matters: a peer may
   * announce only itself, and only the pinned owner may introduce or change anyone else. Nobody
   * but the owner's own envelope may touch the owner's entry (its mailbox is pinned by the invite).
   */
  private upsertPeerFromRecord(rec: Record<string, unknown>, sourcePrismId: string): void {
    const prismId = typeof rec.prismId === 'string' ? rec.prismId.trim() : '';
    if (!prismId || prismId === this.keys.prismId) return;
    const sourceIsOwner = sourcePrismId === this.invite.ownerPrismId;
    if (prismId === this.invite.ownerPrismId) {
      // The owner's mailbox and keys are pinned by the invite; only its roster name may change (HB-2).
      const ownerEntry = this.peersById.get(prismId);
      const rosterLabel = typeof rec.label === 'string' ? rec.label.trim() : '';
      if (ownerEntry && sourceIsOwner && rosterLabel) {
        ownerEntry.label = rosterLabel;
        ownerEntry.labelFromRoster = true;
      }
      return;
    }
    if (sourcePrismId !== prismId && !sourceIsOwner) {
      this.addLog('warn', 'webcrypto', `Ignored peer record for ${prismId} from ${sourcePrismId}`, 'only a peer or the owner may introduce a peer');
      return;
    }
    const prev = this.peersById.get(prismId);
    const recLabel = typeof rec.label === 'string' && rec.label.trim() ? rec.label.trim() : '';
    // HB-2: members are addressed by the name the owner's roster gives them, not a self-announced one.
    const labelFromRoster = (sourceIsOwner && Boolean(recLabel)) || Boolean(prev?.labelFromRoster);
    const label =
      sourceIsOwner && recLabel
        ? recLabel
        : prev?.labelFromRoster
          ? prev.label
          : recLabel || prev?.label || prismId.replace(/^prism:/, '').slice(0, 20);
    const ipnsMailbox =
      typeof rec.ipnsMailbox === 'string' && rec.ipnsMailbox.trim()
        ? rec.ipnsMailbox.trim()
        : prev?.ipnsMailbox ?? '';
    const hpkePublicKey =
      typeof rec.hpkePublicKey === 'string' && rec.hpkePublicKey.trim()
        ? rec.hpkePublicKey.trim()
        : prev?.hpkePublicKey;

    const updated: SandboxedPeerState = {
      prismId,
      label,
      labelFromRoster,
      memberSince: prev?.memberSince ?? (sourceIsOwner ? new Date().toISOString() : undefined),
      ipnsMailbox,
      hpkePublicKey,
      active: prev?.active ?? true,
      lastHeadSeq: prev?.lastHeadSeq ?? 0,
      lastSeenAt: prev?.lastSeenAt ?? new Date().toISOString(),
      eventCount: prev?.eventCount ?? 0,
    };
    this.peersById.set(prismId, updated);
    void this.store.upsertPeer({
      prismId: updated.prismId,
      label: updated.label,
      ipnsMailbox: updated.ipnsMailbox,
      hpkePublicKey: updated.hpkePublicKey ?? '',
      kind: rec.kind === 'agent' ? 'agent' : 'human',
      updatedAt: updated.lastSeenAt ?? new Date().toISOString(),
    });
  }

  private ensureSpaceAndStudioContext(spaceId: string, spaceName: string, threadId?: string): void {
    const nowIso = new Date().toISOString();
    const existing = this.spacesById.get(spaceId);
    if (existing) {
      if (threadId && !existing.threadIds.includes(threadId)) {
        existing.threadIds = [...existing.threadIds, threadId];
      }
      if (spaceName && spaceName !== spaceId) {
        existing.name = spaceName;
      }
    } else {
      this.spacesById.set(spaceId, {
        spaceId,
        name: spaceName || spaceId,
        threadIds: threadId ? [threadId] : [],
        joinedAt: nowIso,
      });
    }

    this.projectContexts.createProjectContext({
      name: spaceName || spaceId,
      purpose: `Verdant Space ${spaceId} assigned to ${this.keys.label} via VerdantUI.`,
      domain: 'enterprise-ops',
      audience: 'team',
      dataClassification: 'operational',
      usesLocalAi: true,
      involvesPayments: false,
      boundThreadId: threadId,
      boundKeywords: [spaceId.toLowerCase(), (spaceName || spaceId).toLowerCase()],
      origin: 'discovered',
    });
  }

  /**
   * Verifies & applies `verdant/helper-revocation/1` and `verdant/helper-authorization/1`
   * regardless of whether they arrive in an outer relayPayload or inside an HPKE-sealed envelope.
   * Revocation is always checked before authorization and permanently dominates.
   */
  private applyHelperControlPayload(payload: Record<string, unknown>): {
    mutated: boolean;
    revokedSelf: boolean;
  } {
    let mutated = false;

    const revocationCandidate =
      payload.type === HELPER_REVOCATION_SCHEMA || payload.schema === HELPER_REVOCATION_SCHEMA
        ? ((payload.helperRevocation as SignedHelperRevocation | undefined) ??
            (payload as unknown as SignedHelperRevocation))
        : (payload.helperRevocation as SignedHelperRevocation | undefined);

    if (revocationCandidate && revocationCandidate.schema === HELPER_REVOCATION_SCHEMA) {
      const check = verifyHelperRevocation({
        revocation: revocationCandidate,
        expectedOwnerKey: this.invite.ownerPublicKeyJwk,
      });
      if (check.ok) {
        this.revokedPrismIds.add(revocationCandidate.targetPrismId);
        mutated = true;
        if (revocationCandidate.targetPrismId === this.keys.prismId) {
          this.approvalStatus = 'revoked';
          this.revokedAt = revocationCandidate.revokedAt;
          this.revocationReason = revocationCandidate.reason;
          this.approvalNote = `Revoked by human owner in VerdantUI (${revocationCandidate.reason}). Coordination halted.`;
          this.stopPolling();
          this.addLog(
            'warn',
            'webcrypto',
            `Verified owner revocation ${revocationCandidate.revocationId} — helper access permanently halted`,
            revocationCandidate.reason,
          );
          return { mutated: true, revokedSelf: true };
        }
      } else {
        this.addLog(
          'warn',
          'webcrypto',
          `Rejected untrusted helper revocation (${check.reason})`,
        );
      }
    }

    const authzCandidate =
      payload.type === HELPER_AUTHORIZATION_SCHEMA || payload.schema === HELPER_AUTHORIZATION_SCHEMA
        ? ((payload.helperAuthorization as SignedHelperAuthorization | undefined) ??
            (payload as unknown as SignedHelperAuthorization))
        : (payload.helperAuthorization as SignedHelperAuthorization | undefined);

    if (authzCandidate && authzCandidate.schema === HELPER_AUTHORIZATION_SCHEMA) {
      const check = verifyHelperAuthorization({
        authz: authzCandidate,
        expectedOwnerKey: this.invite.ownerPublicKeyJwk,
        expectedHelperPrismId: this.keys.prismId,
        revokedPrismIds: this.revokedPrismIds,
      });
      if (check.ok) {
        this.approvalStatus = 'linked';
        this.authorizationGrantId = authzCandidate.grantId;
        this.authorizedAt = authzCandidate.issuedAt;
        this.scopes = normalizeAgentScopes(authzCandidate.scopes);
        this.approvalNote = `Linked via owner grant ${authzCandidate.grantId}. Ready to coordinate in Spaces and Threads assigned by the human in VerdantUI.`;
        this.addLog(
          'info',
          'webcrypto',
          `Owner approved helper profile (${authzCandidate.grantId}) — profile is now LINKED`,
          `Scopes: ${this.scopes.join(', ')}`,
        );
        mutated = true;
      } else if (authzCandidate.helperPrismId === this.keys.prismId) {
        this.addLog(
          'warn',
          'webcrypto',
          `Rejected helper authorization (${check.reason})`,
        );
      }
    }

    return { mutated, revokedSelf: false };
  }

  private async handleDecryptedStitchPayload(
    decrypted: Record<string, unknown>,
    fallbackPeerPrismId: string,
    fallbackPeerLabel: string,
  ): Promise<boolean> {
    let mutated = false;

    // Also inspect HPKE-sealed payloads for owner revocation / authorization
    const innerControl = this.applyHelperControlPayload(decrypted);
    if (innerControl.revokedSelf) {
      return true;
    }
    if (innerControl.mutated) mutated = true;

    if (decrypted.profile && typeof decrypted.profile === 'object') {
      this.upsertPeerFromRecord(decrypted.profile as Record<string, unknown>, fallbackPeerPrismId);
      mutated = true;
    }

    // Space policy / space binding
    if (decrypted.spacePolicy && typeof decrypted.spacePolicy === 'object') {
      const sp = decrypted.spacePolicy as Record<string, unknown>;
      const spaceId =
        typeof sp.spaceId === 'string'
          ? sp.spaceId
          : typeof sp.id === 'string'
            ? sp.id
            : '';
      if (spaceId) {
        const spaceName =
          typeof sp.name === 'string' && sp.name.trim() ? sp.name.trim() : spaceId;
        this.ensureSpaceAndStudioContext(spaceId, spaceName);
        mutated = true;
      }
    }

    // Thread metadata & participants (how human adds helper to threads/spaces in VerdantUI)
    let threadId = '';
    let threadTitle = '';
    let mlsEpoch = 1;

    if (decrypted.thread && typeof decrypted.thread === 'object') {
      const thr = decrypted.thread as Record<string, unknown>;
      threadId = typeof thr.id === 'string' ? thr.id : '';
      threadTitle = typeof thr.title === 'string' ? thr.title : threadId;
      mlsEpoch = typeof thr.mlsEpoch === 'number' && thr.mlsEpoch >= 1 ? thr.mlsEpoch : 1;
      const spaceId = typeof thr.spaceId === 'string' && thr.spaceId.trim() ? thr.spaceId.trim() : null;

      if (threadId) {
        // A roster record is the whole membership at its epoch: it replaces the previous one.
        const rawParticipantsIn = Array.isArray(thr.participants) ? thr.participants : [];
        const participantIds = rawParticipantsIn.length > 0
          ? new Set<string>()
          : this.threadParticipants.get(threadId) ?? new Set<string>();
        const rawParticipants = Array.isArray(thr.participants)
          ? (thr.participants as Array<Record<string, unknown>>)
          : [];
        for (const p of rawParticipants) {
          if (p && typeof p === 'object') {
            this.upsertPeerFromRecord(p, fallbackPeerPrismId);
            if (typeof p.prismId === 'string' && p.prismId) {
              participantIds.add(p.prismId);
            }
          }
        }
        this.threadParticipants.set(threadId, participantIds);

        const prevThread = this.threadsById.get(threadId);
        this.threadsById.set(threadId, {
          id: threadId,
          title: threadTitle || prevThread?.title || threadId,
          spaceId: spaceId ?? prevThread?.spaceId ?? null,
          mlsEpoch,
          participantCount: Math.max(rawParticipants.length, participantIds.size, prevThread?.participantCount ?? 1),
          eventCount: prevThread?.eventCount ?? 0,
          lastEventAt: prevThread?.lastEventAt ?? new Date().toISOString(),
        });

        if (spaceId) {
          const spaceLabel =
            typeof thr.spaceName === 'string' && thr.spaceName.trim()
              ? thr.spaceName.trim()
              : this.spacesById.get(spaceId)?.name ?? threadTitle ?? spaceId;
          this.ensureSpaceAndStudioContext(spaceId, spaceLabel, threadId);
        } else if (threadTitle) {
          this.projectContexts.createProjectContext({
            name: threadTitle,
            purpose: `Verdant thread ${threadId} assigned to ${this.keys.label} in VerdantUI.`,
            domain: 'enterprise-ops',
            audience: 'team',
            dataClassification: 'operational',
            usesLocalAi: true,
            involvesPayments: false,
            boundThreadId: threadId,
            boundKeywords: [threadTitle.toLowerCase(), threadId.toLowerCase()],
            origin: 'discovered',
          });
        }

        if (!prevThread) {
          this.addLog(
            'info',
            'verdant',
            `Joined thread "${threadTitle}" (${threadId})`,
            spaceId ? `Space ${spaceId} · ${rawParticipants.length} participant(s)` : `${rawParticipants.length} participant(s)`,
          );
        }
        mutated = true;
      }
    }

    // Thread event (`verdant/thread-event/1`)
    const evObj =
      decrypted.event && typeof decrypted.event === 'object'
        ? (decrypted.event as Record<string, unknown>)
        : typeof decrypted.schema === 'string' && decrypted.schema === 'verdant/thread-event/1'
          ? decrypted
          : null;

    if (evObj && typeof evObj.id === 'string' && typeof evObj.body === 'string') {
      // A thread event is accepted only if signed, bound to its author's Prism ID (or the pinned owner
      // key), and authored by the peer whose authenticated envelope carried it. Sealing alone proves
      // nothing: anyone who knows this helper's public HPKE key can seal to it.
      const evJwk = evObj.publicKeyJwk as { x?: string; y?: string } | undefined;
      const evSender = typeof evObj.senderPrismId === 'string' ? evObj.senderPrismId : '';
      const evAuthentic =
        typeof evObj.signatureHex === 'string' &&
        Boolean(evJwk) &&
        verifyVerdantThreadEventSignature(evObj) &&
        evSender === fallbackPeerPrismId &&
        (evSender === this.invite.ownerPrismId
          ? sameP256Key(evJwk, this.invite.ownerPublicKeyJwk)
          : prismIdBindsP256Key(evSender, evJwk));
      if (!evAuthentic) {
        this.addLog(
          'warn',
          'webcrypto',
          `Rejected thread event ${evObj.id} from ${evSender || 'unknown'}: unsigned, mis-signed or not authored by its sender`,
        );
        return mutated;
      }

      const evThreadId = (typeof evObj.threadId === 'string' && evObj.threadId) || threadId || 'thr-direct';
      const existingThread = this.threadsById.get(evThreadId);
      const evThreadTitle = existingThread?.title || threadTitle || evThreadId;
      const senderPrismId =
        (typeof evObj.senderPrismId === 'string' && evObj.senderPrismId) || fallbackPeerPrismId;
      const peerEntry = this.peersById.get(senderPrismId);
      const isSelf = senderPrismId === this.keys.prismId;
      const senderLabel = isSelf
        ? this.keys.label
        : peerEntry?.label || fallbackPeerLabel || senderPrismId;

      const summaryEvent: ThreadEventSummary = {
        id: evObj.id,
        threadId: evThreadId,
        threadTitle: evThreadTitle,
        at: typeof evObj.at === 'string' ? evObj.at : new Date().toISOString(),
        senderPrismId,
        senderLabel,
        senderKind: evObj.senderKind === 'agent' ? 'agent' : 'human',
        kind: typeof evObj.kind === 'string' ? evObj.kind : 'message',
        body: evObj.body,
        schema: typeof evObj.schema === 'string' ? evObj.schema : null,
        isSelf,
        data:
          evObj.data && typeof evObj.data === 'object'
            ? (evObj.data as Record<string, unknown>)
            : null,
      };

      const isNewEvent = !this.store.getEventByIdSync(summaryEvent.id);
      await this.store.upsertEvent(summaryEvent);

      if (peerEntry && isNewEvent) {
        peerEntry.eventCount += 1;
        peerEntry.active = true;
        peerEntry.lastSeenAt = summaryEvent.at;
      }

      if (!existingThread) {
        this.threadsById.set(evThreadId, {
          id: evThreadId,
          title: evThreadTitle,
          spaceId: null,
          mlsEpoch,
          participantCount: 2,
          eventCount: 1,
          lastEventAt: summaryEvent.at,
        });
      } else if (isNewEvent) {
        existingThread.eventCount += 1;
        existingThread.lastEventAt = summaryEvent.at;
      }

      const allEvents = this.store.getAllEventsSync();
      const newlyDecodedWitnesses = await this.inspector.ingestFromEvents([summaryEvent]);
      this.projectContexts.refreshFromEvents(allEvents);
      mutated = true;

      // Only coordinate & reply once human owner has approved (`linked`) and never if `revoked`
      if (
        this.approvalStatus === 'linked' &&
        !summaryEvent.isSelf &&
        !this.handledEventIds.has(summaryEvent.id)
      ) {
        this.handledEventIds.add(summaryEvent.id);
        await this.evaluateAndCoordinateEvent(summaryEvent);
      }

      // Autonomous witness-unblocking follow-through: when a signed source/diff witness arrives
      // matching an open AS-5 `awaiting-witness` commitment, wake up and fulfill it automatically.
      if (this.approvalStatus === 'linked' && newlyDecodedWitnesses.length > 0) {
        for (const witness of newlyDecodedWitnesses) {
          const unblockedItems = this.workTracker.findUnblockedByWitness(witness);
          for (const unblocked of unblockedItems) {
            await this.fulfillUnblockedCommitment(unblocked, witness);
          }
        }
      }
    }

    return mutated;
  }

  private buildProfileTelemetry(): VerdantTelemetrySummary {
    return {
      serviceName: `verdant-helper-${this.keys.label}`,
      serviceVersion: RUNTIME_META.containerVersion,
      instanceId: this.profileId,
      operationsTotal: this.pollCycleCount + this.publishedCount,
      refusalsTotal: this.assistantEngine.getMetrics().repliesRefusedByGate,
      spansCount: this.wakes.length,
      recentSpans: [],
      p50LatencyMs: this.assistantEngine.getStatus().averageLatencyMs ?? 0,
      p95LatencyMs: this.assistantEngine.getStatus().p95LatencyMs ?? 0,
      outboxTotal: this.publishedCount,
      outboxPending: 0,
      outboxSealed: this.publishedCount,
      ipnsHeadSeq: this.ipnsHeadSeq,
      ipnsHeadEnvelopeId: this.prevEnvelopeRaw?.id ?? '',
      ipnsHeadDigest: this.prevEnvelopeRaw?.digest ?? '',
      ipnsHeadIssuedAt: this.lastPollAt,
      pushBoundPeers: [...this.peersById.values()].map((p) => p.label),
      pushChannelActive: this.approvalStatus === 'linked',
      cachedIpnsParts: this.store.getCachedIpnsPartCount(),
      telemetryCacheHits: 0,
      telemetryCacheMisses: 0,
      backfillRecoveries: 0,
    };
  }

  private buildProfileDeploymentInfo(): DeploymentInfo {
    return {
      appName: RUNTIME_META.appName,
      containerVersion: RUNTIME_META.containerVersion,
      executionTopology: 'browser-client-only',
      enrollmentState: 'public-ipns-observer',
      verdantProtocolVersion: RUNTIME_META.verdantProtocolVersion,
      runtimeEngine: 'Sandboxed Verdant Studio Helper',
      storageBackend: this.store.getStorageBackendLabel(),
      originUrl: typeof window !== 'undefined' ? window.location.origin : '',
      startedAt: this.createdAt,
      uptimeSec: Math.max(0, Math.floor((Date.now() - Date.parse(this.createdAt)) / 1000)),
      identityPrismId: this.keys.prismId,
      identityLabel: this.keys.label,
      identityMailbox: this.keys.ipnsMailbox,
      identityKeyFingerprint: this.keys.prismId.slice(-8),
      browserSessionFingerprint: this.profileId,
    };
  }

  private async evaluateAndCoordinateEvent(ev: ThreadEventSummary): Promise<void> {
    const identity = { prismId: this.keys.prismId, label: this.keys.label };
    const decision = evaluateEventBatch([ev], identity);

    if (!decision.shouldInvokeAssistant) {
      this.assistantEngine.recordTier0Gate(1);
      this.addLog('gate', 'gate', `Tier-0 recorded ${ev.id}: ${decision.reason}`);
      return;
    }

    // HB-3..HB-5: probes, roll calls and questions are answered from the helper's own state;
    // anything else is a task, tracked as work and acknowledged with its work item.
    const intent = wholeSpaceRewriter.classifyCoordinationIntent(ev, identity);
    const kind = classifyHelperMessage(ev.body, this.keys.label, intent.isRollcall);
    const workItem = kind === 'task' ? this.workTracker.registerAssignment(ev) : null;
    await this.executeFulfillmentWake({
      triggerEvent: ev,
      workItem,
      routingTier: decision.tier,
      gateReason: `${decision.reason} · ${kind}`,
      witnessSha256: null,
      compose: (result) =>
        kind === 'task' && workItem
          ? composeTaskReply({
              senderLabel: this.addresseeOf(ev),
              eventId: ev.id,
              workId: workItem.id,
              workTitle: workItem.title,
              awaitingRefs: result.awaitingWitness ? result.missingSubjectRefs : [],
            })
          : composeHelperReply({ kind, senderLabel: this.addresseeOf(ev), eventId: ev.id, body: ev.body, state: this.selfState() }),
    });
  }

  /**
   * HB-2: who a reply is addressed to. The owner's roster names its members; a name a member
   * announced for itself is not a roster name, so a member the roster has not named is addressed by
   * its Prism ID, which is unambiguous.
   */
  private addresseeOf(ev: { senderPrismId: string; senderLabel: string }): string {
    const peer = this.peersById.get(ev.senderPrismId);
    return peer?.labelFromRoster ? peer.label : ev.senderPrismId;
  }

  /** What the helper knows about itself, for the replies it composes (HB-3, HB-4). */
  private selfState(): HelperSelfState {
    const summary = this.workTracker.getSummary();
    return {
      prismId: this.keys.prismId,
      label: this.keys.label,
      scopes: [...this.scopes],
      openWork: summary.items
        .filter((i) => i.status === 'in-progress' || i.status === 'queued' || i.status === 'awaiting-witness')
        .map((i) => ({ title: i.title, status: i.status, threadTitle: i.threadTitle })),
      threadTitles: [...this.threadsById.values()].map((t) => t.title),
    };
  }

  private async fulfillUnblockedCommitment(
    workItem: WorkItem,
    witness: InspectedWitness,
  ): Promise<void> {
    const originalEvent = this.store.getEventByIdSync(workItem.sourceEventId) ?? {
      id: workItem.sourceEventId,
      threadId: workItem.threadId,
      threadTitle: workItem.threadTitle,
      at: workItem.createdAt,
      senderPrismId: this.invite.ownerPrismId,
      senderLabel: workItem.assignedBy,
      senderKind: 'human',
      kind: 'message',
      body: `@${this.keys.label} ${workItem.title}`,
      schema: 'verdant/thread-event/1',
      isSelf: false,
      data: null,
    };

    this.addLog(
      'wake',
      'verdant-assistant',
      `Signed witness ${witness.witnessId} (${witness.computedSha256.slice(0, 10)}) unblocked ${workItem.id}`,
      `Autonomously resuming ${workItem.title}`,
    );

    await this.executeFulfillmentWake({
      triggerEvent: originalEvent,
      workItem,
      routingTier: 'weights-deep',
      gateReason: `Witness ${witness.witnessId} unblocked AS-5 commitment ${workItem.id}`,
      witnessSha256: witness.computedSha256,
      compose: (result) => result.outputText,
    });
  }

  private async executeFulfillmentWake(params: {
    triggerEvent: ThreadEventSummary;
    workItem: WorkItem | null;
    routingTier: 'tier0-gate' | 'weights-fast' | 'weights-deep';
    gateReason: string;
    witnessSha256: string | null;
    /** The reply body for this wake, from the assistant's result (HB-2..HB-5). */
    compose: (result: { outputText: string; awaitingWitness: boolean; missingSubjectRefs: string[] }) => string;
  }): Promise<void> {
    const { triggerEvent: ev, workItem } = params;
    const startedAt = new Date().toISOString();
    const wakeId = `wake-${bytesToHex(randomBytes(4))}`;

    const result = this.assistantEngine.runWake({
      triggerKind: 'verdant-notification',
      routingTier: params.routingTier,
      gateReason: params.gateReason,
      triggerEvents: [ev],
      recentEvents: this.store.getAllEventsSync().slice(0, 60),
      telemetry: this.buildProfileTelemetry(),
      deployment: this.buildProfileDeploymentInfo(),
      sandbox: {
        store: this.store,
        projectContexts: this.projectContexts,
        inspector: this.inspector,
      },
    });

    let publishStatus: WakeRecord['publishStatus'] = 'skipped';
    let publishedEventId: string | null = null;
    let publishedSeq: number | null = null;

    // HB-7: every message addressed to the helper gets one reply; the assistant's admission
    // verdict decides only whether it may act, and a refusal is said, not swallowed.
    const assistantDelivered = result.shouldReply;
    const refused = result.admissionReceipt.verdict === 'refused';
    const composed = refused
      ? `@${this.addresseeOf(ev)} Re ${ev.id}: I can't act on this: ${result.decisionSummary}`
      : params.compose(result);
    result.outputText = composed;
    result.shouldReply = composed.trim().length > 0;
    if (result.shouldReply) {
      const pubRes = await this.publishSignedThreadReply(ev.threadId, composed);
      if (pubRes.ok) {
        publishStatus = 'committed';
        publishedEventId = pubRes.eventId;
        publishedSeq = pubRes.sequence;
        this.assistantEngine.recordReplyPublished();
      } else {
        publishStatus = 'failed';
        this.addLog(
          'warn',
          'ipns',
          `Reply publish failed for ${ev.threadId}: ${pubRes.error ?? 'transport error'}`,
        );
      }
    }

    const completedAt = new Date().toISOString();
    const wake: WakeRecord = {
      wakeId,
      startedAt,
      completedAt,
      triggerKind: 'verdant-notification',
      threadId: ev.threadId,
      threadName: ev.threadTitle,
      triggerEventId: ev.id,
      coalescedCount: 1,
      senderPeer: ev.senderLabel,
      triggerPreview: ev.body.slice(0, 140),
      routingTier: result.routingTier,
      gateReason: params.gateReason,
      assistantIntent: result.assistantIntent,
      projectContextId: result.projectContextId,
      projectContextName: result.projectContextName,
      generatorId: result.generatorId,
      epistemicMode: result.epistemicMode,
      factsExtracted: result.factsExtracted,
      citations: result.citations,
      evidenceSources: result.evidenceSources,
      engineUsed: result.engineUsed,
      modelLabel: result.modelLabel,
      latencyMs: result.latencyMs,
      shouldReply: result.shouldReply,
      decisionSummary: result.decisionSummary,
      outputText: result.outputText,
      publishedEventId,
      publishedSeq,
      publishStatus,
      admissionReceipt: result.admissionReceipt,
      cognitiveTrace: result.cognitiveTrace,
    };

    this.wakes.unshift(wake);
    if (this.wakes.length > MAX_WAKES) {
      this.wakes.length = MAX_WAKES;
    }
    this.recentCognitiveTraces.unshift(result.cognitiveTrace);
    if (this.recentCognitiveTraces.length > 20) {
      this.recentCognitiveTraces.length = 20;
    }

    if (result.projectContextId) {
      this.projectContexts.recordGeneratorRun(
        result.projectContextId,
        {
          runId: `run-${wakeId}`,
          at: completedAt,
          wakeId,
          triggerEventId: ev.id,
          generatorId: result.generatorId ?? 'gen-workload-coordinator',
          epistemicMode: result.epistemicMode ?? 'open-world',
          factsExtracted: result.factsExtracted,
          verdict: result.admissionReceipt.verdict,
          latencyMs: result.latencyMs,
          citations: result.citations,
          summary: result.decisionSummary,
        },
        publishStatus === 'committed',
      );
    }

    if (workItem) this.workTracker.recordWakeOutcome({
      sourceEventId: workItem.sourceEventId,
      threadId: workItem.threadId,
      wakeId,
      shouldReply: assistantDelivered,
      verdict: result.admissionReceipt.verdict,
      outputText: result.outputText,
      capabilities: result.assistantIntent ? [result.assistantIntent] : [],
      awaitingWitness: result.awaitingWitness,
      missingSubjectRefs: result.missingSubjectRefs,
      witnessSha256: params.witnessSha256,
    });

    this.addLog(
      publishStatus === 'committed' ? 'publish' : 'assistant',
      'verdant-assistant',
      `${result.projectContextName ?? 'Space'} · ${result.generatorId} -> ${result.admissionReceipt.verdict.toUpperCase()} (${publishStatus})`,
      result.outputText.slice(0, 140),
      result.projectContextId ?? undefined,
    );
  }

  private async publishSignedThreadReply(
    threadId: string,
    body: string,
  ): Promise<{ ok: boolean; eventId: string | null; sequence: number | null; error?: string }> {
    const thread = this.threadsById.get(threadId);
    const mlsEpoch = thread?.mlsEpoch ?? 1;
    const signedEvent = buildSignedVerdantThreadEvent({
      keys: this.keys,
      threadId,
      kind: 'message',
      mlsEpoch,
      body,
    });

    const { recipients, missing } = this.rosterRecipients(threadId);
    const res = await this.publishSealedThreadEvent(threadId, signedEvent, recipients, true);
    if (res.ok && missing.length > 0) {
      // HB-6: members without a known key get the same event once their profile is found.
      this.pendingRedeliveries.push({
        threadId,
        event: signedEvent,
        sealedTo: recipients.map((r) => r.prismId),
        missing,
        createdAt: new Date().toISOString(),
      });
      this.pendingRedeliveries.splice(0, Math.max(0, this.pendingRedeliveries.length - MAX_PENDING_REDELIVERIES));
      this.addLog('info', 'webcrypto', `Reply ${signedEvent.id} sealed to ${recipients.length} member(s); looking up keys for ${missing.length} more`, missing.join(', '));
    }
    return res;
  }

  /**
   * HB-6: the reply's audience is the thread's current roster (owner and self included); a member
   * is sealed to when the helper holds the HPKE key from that member's signed profile.
   */
  private rosterRecipients(threadId: string): {
    recipients: Array<{ prismId: string; hpkePublicKey: string }>;
    missing: string[];
  } {
    const recipientMap = new Map<string, string>([[this.keys.prismId, this.keys.hpkePublicKeyB64]]);
    const missing: string[] = [];
    const members = new Set<string>([...(this.threadParticipants.get(threadId) ?? []), this.invite.ownerPrismId]);
    for (const pid of members) {
      if (pid === this.keys.prismId) continue;
      const key = this.peersById.get(pid)?.hpkePublicKey;
      if (key) recipientMap.set(pid, key);
      else missing.push(pid);
    }
    return {
      recipients: [...recipientMap.entries()].map(([prismId, hpkePublicKey]) => ({ prismId, hpkePublicKey })),
      missing,
    };
  }

  /**
   * HB-6: finds missing members' keys from the signed profiles on their own mailboxes and
   * republishes pending replies to everyone now keyed. Runs once per poll cycle.
   */
  private async advanceRedeliveries(): Promise<boolean> {
    if (this.pendingRedeliveries.length === 0) return false;
    const now = Date.now();
    this.pendingRedeliveries = this.pendingRedeliveries.filter(
      (p) => now - Date.parse(p.createdAt) < REDELIVERY_WINDOW_MS,
    );
    const wanted = [...new Set(this.pendingRedeliveries.flatMap((p) => p.missing))].filter(
      (pid) => !this.peersById.get(pid)?.hpkePublicKey && now - (this.profileLookupAt.get(pid) ?? 0) >= PROFILE_LOOKUP_COOLDOWN_MS,
    );
    let mutated = false;
    for (let i = 0; i < wanted.length; i += 3) {
      const found = await Promise.all(wanted.slice(i, i + 3).map((pid) => this.lookupMemberProfile(pid)));
      if (found.some(Boolean)) mutated = true;
    }
    for (const pending of [...this.pendingRedeliveries]) {
      const keyed = pending.missing.filter((pid) => this.peersById.get(pid)?.hpkePublicKey);
      if (keyed.length === 0) continue;
      const { recipients, missing } = this.rosterRecipients(pending.threadId);
      const res = await this.publishSealedThreadEvent(pending.threadId, pending.event, recipients, false);
      if (!res.ok) continue;
      pending.sealedTo = recipients.map((r) => r.prismId);
      pending.missing = missing.filter((pid) => pending.missing.includes(pid));
      this.addLog('publish', 'webcrypto', `Re-sealed reply ${pending.event.id} for ${keyed.length} newly keyed member(s)`, keyed.join(', '));
      mutated = true;
    }
    this.pendingRedeliveries = this.pendingRedeliveries.filter((p) => p.missing.length > 0);
    return mutated;
  }

  /** Reads a member's mailbox (head, then history) for its own signed substrate profile. */
  private async lookupMemberProfile(prismId: string): Promise<boolean> {
    this.profileLookupAt.set(prismId, Date.now());
    const peer = this.peersById.get(prismId);
    if (!peer?.ipnsMailbox) return false;
    const isProfile = (r: PeerMailboxPollResult) => {
      const rp = r.relayPayload as Record<string, unknown> | null | undefined;
      const prof = rp?.type === 'verdant/substrate-profile/1' ? (rp.profile as Record<string, unknown> | undefined) : undefined;
      return prof?.prismId === prismId && typeof prof.hpkePublicKey === 'string';
    };
    try {
      const head = await pollPeerMailboxDirect(
        { prismId, label: peer.label, ipnsMailbox: peer.ipnsMailbox },
        this.store,
      );
      if (!head.ok || !head.envelope) return false;
      let hit: PeerMailboxPollResult | undefined = isProfile(head) ? head : undefined;
      if (!hit) {
        const walk = await walkPrevChain(head, new Set(), {
          maxDepth: RUNTIME_PARAMS.prevWalkMaxDepth,
          store: this.store,
          until: isProfile,
        });
        hit = walk.chain.find(isProfile);
      }
      if (!hit) {
        this.addLog('warn', 'ipns', `No readable profile on ${peer.label}'s mailbox yet`, prismId);
        return false;
      }
      this.upsertPeerFromRecord((hit.relayPayload as { profile: Record<string, unknown> }).profile, prismId);
      this.addLog('info', 'webcrypto', `Found ${peer.label}'s key in its signed profile`, prismId);
      return true;
    } catch {
      return false;
    }
  }

  private async publishSealedThreadEvent(
    threadId: string,
    signedEvent: ReturnType<typeof buildSignedVerdantThreadEvent>,
    recipients: Array<{ prismId: string; hpkePublicKey: string }>,
    recordLocally: boolean,
  ): Promise<{ ok: boolean; eventId: string | null; sequence: number | null; error?: string }> {
    const thread = this.threadsById.get(threadId);
    const sealedChat = sealVerdantEncryptedChat({
      threadId,
      senderPrismId: this.keys.prismId,
      event: {
        type: 'verdant/thread-event/1',
        event: signedEvent,
      },
      recipients,
    });

    const nextSeq = this.ipnsHeadSeq + 1;
    const pubRes = await publishVerdantEnvelopeToIpns({
      keys: this.keys,
      payloadKind: 'mls-ciphertext',
      destinationKeyId: threadId,
      relayPayload: {
        type: 'verdant/encrypted-chat/1',
        sealedChat,
      },
      sequence: nextSeq,
      prevEnvelopeRaw: this.prevEnvelopeRaw,
      putRecord: this.putRecord,
    });

    // Record self-authored event in isolated sandbox store (once, not on re-seals)
    if (recordLocally) await this.store.upsertEvent({
      id: signedEvent.id,
      threadId,
      threadTitle: thread?.title ?? threadId,
      at: signedEvent.at,
      senderPrismId: this.keys.prismId,
      senderLabel: this.keys.label,
      senderKind: 'agent',
      kind: signedEvent.kind,
      body: signedEvent.body,
      schema: signedEvent.schema,
      isSelf: true,
    });
    if (thread && recordLocally) {
      thread.eventCount += 1;
      thread.lastEventAt = signedEvent.at;
    }

    if (pubRes.ok) {
      this.ipnsHeadSeq = nextSeq;
      this.publishedCount += 1;
      this.prevEnvelopeRaw = {
        seq: nextSeq,
        id: pubRes.envelope.id,
        digest: pubRes.envelope.digest,
        rawJsonBytes: textEncoder.encode(JSON.stringify(pubRes.envelope)),
      };
      return { ok: true, eventId: signedEvent.id, sequence: nextSeq };
    }

    return { ok: false, eventId: signedEvent.id, sequence: null, error: pubRes.error };
  }

  getSnapshot(
    weightsFramework: WeightsFrameworkStatus,
  ): HelperProfileSnapshot {
    const projectContexts = this.projectContexts.getAll();
    const workTracker = this.workTracker.getSummary();
    const recentEvents = this.store.getAllEventsSync().slice(0, 40);
    const peers: PeerSyncSummary[] = [...this.peersById.values()].map((p) => ({
      prismId: p.prismId,
      label: p.label,
      ipnsMailbox: p.ipnsMailbox,
      active: p.active,
      lastHeadSeq: p.lastHeadSeq,
      lastSeenAt: p.lastSeenAt,
      eventCount: p.eventCount,
    }));

    const verifiedWitnesses: WitnessSummary[] = this.inspector.getAllWitnesses().map((w) => ({
      witnessId: w.witnessId,
      kind: w.kind,
      senderLabel: w.senderLabel,
      at: w.at,
      subjectRef: w.sourceTree?.slice(0, 8) ?? w.commit?.slice(0, 8) ?? w.partEventIds[0] ?? w.witnessId,
      computedSha256: w.computedSha256,
      sha256Verified: w.sha256Verified,
      fileCount: w.files.length,
      verdict: w.releaseSigningVerdict,
      verdictSummary: w.verdictSummary,
    }));

    const transportComm: TransportCommSnapshot = {
      mode: 'browser-autonomous-ipns',
      serverBridgeAvailable: false,
      serverSecretsConfigured: false,
      activePrismId: this.keys.prismId,
      activeMailbox: this.keys.ipnsMailbox,
      activeHpkePublicKey: this.keys.hpkePublicKeyB64,
      canPublish: this.approvalStatus !== 'revoked',
      canDecrypt: this.approvalStatus !== 'revoked',
      publishedCount: this.publishedCount,
      decryptedCount: this.decryptedCount,
      encryptedUnreadableCount: 0,
      lastPublishedEnvelopeId: this.prevEnvelopeRaw?.id ?? null,
      lastPublishedSeq: this.ipnsHeadSeq,
      lastPublishedAt: this.lastPollAt,
      profileAnnouncedAt: this.createdAt,
    };


    return {
      profileId: this.profileId,
      label: this.keys.label,
      prismId: this.keys.prismId,
      ipnsMailbox: this.keys.ipnsMailbox,
      hpkePublicKey: this.keys.hpkePublicKeyB64,
      sandboxDbName: this.sandboxDbName,
      createdAt: this.createdAt,
      approvalStatus: this.approvalStatus,
      approvalNote: this.approvalNote,
      inviteId: this.invite.inviteId,
      ownerPrismId: this.invite.ownerPrismId,
      ownerIpnsMailbox: this.invite.ownerIpnsMailbox,
      scopes: [...this.scopes],
      joinRequestId: this.joinRequestId,
      joinRequestSentAt: this.joinRequestSentAt,
      joinDropIpnsName: this.invite.joinDropIpnsName,
      authorizationGrantId: this.authorizationGrantId,
      authorizedAt: this.authorizedAt,
      revokedAt: this.revokedAt,
      revocationReason: this.revocationReason,
      joinedSpaces: [...this.spacesById.values()],
      joinedThreads: [...this.threadsById.values()],
      projectContexts,
      peers,
      workTracker,
      verifiedWitnesses,
      wakes: this.wakes.slice(0, 20),
      recentEvents,
      recentCognitiveTraces: this.recentCognitiveTraces.slice(0, 12),
      logs: this.logs.slice(0, 30),
      metrics: {
        ipnsHeadSeq: this.ipnsHeadSeq,
        publishedCount: this.publishedCount,
        decryptedCount: this.decryptedCount,
        pollCycleCount: this.pollCycleCount,
        pollStage: this.pollStage,
        lastPollAt: this.lastPollAt,
        nextPollAt: this.nextPollAt,
        cachedIpnsParts: this.store.getCachedIpnsPartCount(),
      },
    };
  }
}
