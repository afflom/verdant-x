/**
 * Multi-Browser & Multi-Tab Concurrency Management Framework
 *
 * Designed for static client-side deployments (e.g., GitHub Pages) that may be
 * open simultaneously across multiple tabs in the same browser AND across
 * multiple independent browsers/devices:
 *
 *  Layer 1 — Same-Browser Mutual Exclusion (Web Locks API + Lease Fallback):
 *    Uses `navigator.locks.request()` when available for OS/browser-level leader
 *    election with instant automatic failover on tab close/crash. Falls back
 *    seamlessly to a `localStorage` TTL lease with monotonic `fencingToken`.
 *
 *  Layer 2 — BroadcastChannel State Replication & Peer Mesh:
 *    Only the elected `leader` tab performs active IPNS polling, wake synthesis,
 *    and self-refinement writes. `standby` tabs mirror live state updates over
 *    `BroadcastChannel` + `storage` events without duplicating network traffic.
 *
 *  Layer 3 — Cross-Browser / Multi-Device Anti-Collision Controls:
 *    - Deterministic jittered poll slot (`slotOffsetMs`) prevents thundering-herd
 *      bursts when N independent browsers open the same GitHub Pages URL.
 *    - IPNS head-sequence & self-envelope yield check ensures independent browsers
 *      yield cleanly when another instance already progressed the thread head.
 */

import type { ConcurrencyRole, ConcurrencyStatus, ThreadEventSummary } from '../types/container';
import { sha256Hex } from './crypto';

const LEADER_LOCK_NAME = 'verdant-designer-helper-leader-v1';
const CHANNEL_NAME = 'verdant-designer-helper-mesh-v2';
const LEASE_STORAGE_KEY = 'verdant_helper_leader_lease_v1';
const LEASE_TTL_MS = 12_000;
const HEARTBEAT_INTERVAL_MS = 4_000;
const PEER_STALE_MS = 15_000;

interface StoredLeaseRecord {
  leaderId: string;
  fencingToken: number;
  expiresAtMs: number;
  updatedAt: string;
}

export interface LeaderSyncPayload {
  fencingToken: number;
  stateRevision: number;
  ipnsHeadSeq: number;
  ipnsHeadEnvelopeId: string;
  ipnsHeadDigest: string;
  ipnsHeadIssuedAt: string | null;
  lastReachablePeers: number;
  pollCycleCount: number;
  lastPollAt: string | null;
  nextPollAt: string | null;
}

export interface MeshMessage {
  type:
    | 'presence-ping'
    | 'presence-pong'
    | 'sync-request'
    | 'leader-heartbeat'
    | 'state-sync'
    | 'verdant-event';
  senderId: string;
  fencingToken: number;
  at: string;
  sync?: LeaderSyncPayload;
  event?: ThreadEventSummary;
}

export interface ConcurrencyCallbacks {
  onRoleChanged: (role: ConcurrencyRole, fencingToken: number, failover: boolean) => void;
  onStateSyncReceived: (sync: LeaderSyncPayload) => void;
  onPeerEventReceived: (event: ThreadEventSummary) => void;
  onPeerTopologyChanged: () => void;
}

function readLeaseFromStorage(): StoredLeaseRecord | null {
  try {
    if (typeof globalThis.localStorage === 'undefined') return null;
    const raw = globalThis.localStorage.getItem(LEASE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredLeaseRecord>;
    if (
      typeof parsed.leaderId === 'string' &&
      typeof parsed.fencingToken === 'number' &&
      typeof parsed.expiresAtMs === 'number'
    ) {
      return {
        leaderId: parsed.leaderId,
        fencingToken: parsed.fencingToken,
        expiresAtMs: parsed.expiresAtMs,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writeLeaseToStorage(lease: StoredLeaseRecord): void {
  try {
    if (typeof globalThis.localStorage === 'undefined') return;
    globalThis.localStorage.setItem(LEASE_STORAGE_KEY, JSON.stringify(lease));
  } catch {
    // ignore storage quota/privacy-mode errors
  }
}

function computeDeterministicSlotOffsetMs(instanceId: string): number {
  const hashHex = sha256Hex(`slot:${instanceId}`).slice(0, 4);
  const bucket = parseInt(hashHex, 16) % 10;
  // Spread independent browsers smoothly across a 0..4.5s window
  return bucket * 500;
}

export class MultiBrowserConcurrencyManager {
  readonly instanceId: string;
  readonly slotOffsetMs: number;

  private role: ConcurrencyRole = 'standby';
  private leaderId: string;
  private fencingToken = 1;
  private lockMechanism: ConcurrencyStatus['lockMechanism'] = 'single-instance';
  private stateRevision = 0;
  private failoversHandled = 0;
  private syncedStandbyFrames = 0;
  private crossBrowserYields = 0;
  private lastHeartbeatAt: string | null = null;

  private started = false;
  private stopped = false;
  private callbacks: ConcurrencyCallbacks | null = null;
  private channel: BroadcastChannel | null = null;
  private readonly livePeers = new Map<string, number>();
  private lastPublishedSync: LeaderSyncPayload | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private releaseWebLock: (() => void) | null = null;
  private storageListener: ((ev: StorageEvent) => void) | null = null;
  private unloadListener: (() => void) | null = null;

  constructor(instanceId?: string) {
    if (instanceId) {
      this.instanceId = instanceId;
    } else {
      let entropy = `${Date.now()}-${performance.now()}`;
      if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
        const buf = new Uint8Array(12);
        crypto.getRandomValues(buf);
        entropy += '-' + Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('');
      }
      this.instanceId = `brw-${sha256Hex(entropy).slice(0, 8)}`;
    }
    this.leaderId = this.instanceId;
    this.slotOffsetMs = computeDeterministicSlotOffsetMs(this.instanceId);
  }

  isLeader(): boolean {
    return this.role === 'leader';
  }

  getRole(): ConcurrencyRole {
    return this.role;
  }

  getFencingToken(): number {
    return this.fencingToken;
  }

  setStateRevision(rev: number): void {
    if (rev > this.stateRevision) {
      this.stateRevision = rev;
    }
  }

  recordCrossBrowserYield(): void {
    this.crossBrowserYields += 1;
  }

  isChannelActive(): boolean {
    return this.channel !== null;
  }

  start(callbacks: ConcurrencyCallbacks): void {
    if (this.started) return;
    this.started = true;
    this.stopped = false;
    this.callbacks = callbacks;

    this.attachBroadcastChannel();
    this.attachStorageListener();
    this.attachUnloadListener();

    const hasWebLocks =
      typeof navigator !== 'undefined' &&
      typeof navigator.locks?.request === 'function';

    if (hasWebLocks) {
      this.lockMechanism = 'web-locks';
      this.requestWebLockLeadership();
    } else if (typeof globalThis.localStorage !== 'undefined') {
      this.lockMechanism = 'lease-heartbeat';
      this.evaluateLeaseLeadership(false);
    } else {
      // Headless / isolated environment without shared browser APIs
      this.lockMechanism = 'single-instance';
      this.promoteToLeader(false);
    }

    this.heartbeatTimer = setInterval(() => {
      this.runHeartbeatTick();
    }, HEARTBEAT_INTERVAL_MS);
  }

  stop(): void {
    this.stopped = true;
    this.started = false;

    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    if (this.releaseWebLock) {
      try {
        this.releaseWebLock();
      } catch {
        // ignore
      }
      this.releaseWebLock = null;
    }

    // Explicitly expire lease if we own it so another tab promotes immediately
    const lease = readLeaseFromStorage();
    if (lease && lease.leaderId === this.instanceId) {
      writeLeaseToStorage({
        ...lease,
        expiresAtMs: Date.now() - 1,
        updatedAt: new Date().toISOString(),
      });
    }

    if (this.storageListener && typeof window !== 'undefined') {
      window.removeEventListener('storage', this.storageListener);
      this.storageListener = null;
    }

    if (this.unloadListener && typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this.unloadListener);
      window.removeEventListener('beforeunload', this.unloadListener);
      this.unloadListener = null;
    }

    if (this.channel) {
      try {
        this.channel.close();
      } catch {
        // ignore
      }
      this.channel = null;
    }

    this.livePeers.clear();
  }

  private requestWebLockLeadership(): void {
    if (typeof navigator === 'undefined' || !navigator.locks?.request) return;

    // Immediately check if another tab holds the lock so UI reflects `standby` right away
    void navigator.locks
      .request(
        LEADER_LOCK_NAME,
        { mode: 'exclusive', ifAvailable: true },
        (lock) => {
          if (!lock) {
            // Another tab currently holds leadership -> wait asynchronously for failover
            const existing = readLeaseFromStorage();
            if (existing) {
              this.leaderId = existing.leaderId;
              this.fencingToken = Math.max(this.fencingToken, existing.fencingToken);
            }
            this.demoteToStandby();
            this.queueBlockingWebLockWait();
            return;
          }
          // We immediately acquired leadership! Hold lock until stop() or tab unload.
          return new Promise<void>((resolve) => {
            this.releaseWebLock = resolve;
            this.promoteToLeader(false);
          });
        },
      )
      .catch(() => {
        this.lockMechanism = 'lease-heartbeat';
        this.evaluateLeaseLeadership(false);
      });
  }

  private queueBlockingWebLockWait(): void {
    if (this.stopped || typeof navigator === 'undefined' || !navigator.locks?.request) return;
    void navigator.locks
      .request(LEADER_LOCK_NAME, { mode: 'exclusive' }, () => {
        if (this.stopped) return;
        return new Promise<void>((resolve) => {
          this.releaseWebLock = resolve;
          this.promoteToLeader(true);
        });
      })
      .catch(() => {
        if (!this.stopped) {
          this.lockMechanism = 'lease-heartbeat';
          this.evaluateLeaseLeadership(true);
        }
      });
  }

  private evaluateLeaseLeadership(isFailoverCheck: boolean): void {
    const now = Date.now();
    const existing = readLeaseFromStorage();

    if (!existing || existing.expiresAtMs <= now || existing.leaderId === this.instanceId) {
      const wasLeader = this.role === 'leader';
      const nextToken = Math.max(this.fencingToken, (existing?.fencingToken ?? 0) + (wasLeader ? 0 : 1));
      this.fencingToken = nextToken;
      writeLeaseToStorage({
        leaderId: this.instanceId,
        fencingToken: nextToken,
        expiresAtMs: now + LEASE_TTL_MS,
        updatedAt: new Date().toISOString(),
      });
      if (!wasLeader) {
        this.promoteToLeader(isFailoverCheck && existing !== null && existing.leaderId !== this.instanceId);
      }
    } else {
      this.leaderId = existing.leaderId;
      this.fencingToken = Math.max(this.fencingToken, existing.fencingToken);
      if (this.role !== 'standby') {
        this.demoteToStandby();
      }
    }
  }

  private promoteToLeader(wasFailover: boolean): void {
    const prev = readLeaseFromStorage();
    const nextToken = Math.max(this.fencingToken, (prev?.fencingToken ?? 0) + 1);
    this.role = 'leader';
    this.leaderId = this.instanceId;
    this.fencingToken = nextToken;
    this.lastHeartbeatAt = new Date().toISOString();
    if (wasFailover) {
      this.failoversHandled += 1;
    }

    writeLeaseToStorage({
      leaderId: this.instanceId,
      fencingToken: this.fencingToken,
      expiresAtMs: Date.now() + LEASE_TTL_MS,
      updatedAt: this.lastHeartbeatAt,
    });

    this.broadcast({
      type: 'leader-heartbeat',
      senderId: this.instanceId,
      fencingToken: this.fencingToken,
      at: this.lastHeartbeatAt,
    });

    this.callbacks?.onRoleChanged('leader', this.fencingToken, wasFailover);
  }

  private demoteToStandby(): void {
    const changed = this.role !== 'standby';
    this.role = 'standby';
    if (this.releaseWebLock) {
      try {
        this.releaseWebLock();
      } catch {
        // ignore
      }
      this.releaseWebLock = null;
    }
    if (changed) {
      this.callbacks?.onRoleChanged('standby', this.fencingToken, false);
    } else {
      this.callbacks?.onPeerTopologyChanged();
    }
    this.requestStateSync();
  }

  private runHeartbeatTick(): void {
    if (this.stopped) return;
    const now = Date.now();
    this.lastHeartbeatAt = new Date(now).toISOString();

    // Prune stale peer tabs
    let pruned = false;
    for (const [id, seenAt] of this.livePeers) {
      if (now - seenAt > PEER_STALE_MS) {
        this.livePeers.delete(id);
        pruned = true;
      }
    }

    if (this.role === 'leader') {
      writeLeaseToStorage({
        leaderId: this.instanceId,
        fencingToken: this.fencingToken,
        expiresAtMs: now + LEASE_TTL_MS,
        updatedAt: this.lastHeartbeatAt,
      });
      this.broadcast({
        type: 'leader-heartbeat',
        senderId: this.instanceId,
        fencingToken: this.fencingToken,
        at: this.lastHeartbeatAt,
      });
    } else {
      this.broadcast({
        type: 'presence-ping',
        senderId: this.instanceId,
        fencingToken: this.fencingToken,
        at: this.lastHeartbeatAt,
      });
      if (this.lockMechanism === 'lease-heartbeat') {
        this.evaluateLeaseLeadership(true);
      }
    }

    if (pruned) {
      this.callbacks?.onPeerTopologyChanged();
    }
  }

  /**
   * Leader broadcasts fresh IPNS/state metadata to all standby tabs so they stay
   * synchronized in real time with zero redundant IPNS fetches.
   */
  publishStateSync(sync: LeaderSyncPayload): void {
    if (this.role !== 'leader') return;
    this.stateRevision = Math.max(this.stateRevision, sync.stateRevision);
    this.lastPublishedSync = sync;
    this.broadcast({
      type: 'state-sync',
      senderId: this.instanceId,
      fencingToken: this.fencingToken,
      at: new Date().toISOString(),
      sync,
    });
  }

  /**
   * Leader replicates a newly ingested Verdant thread event to standby tabs in real time.
   */
  publishPeerEvent(event: ThreadEventSummary): void {
    if (this.role !== 'leader') return;
    this.broadcast({
      type: 'verdant-event',
      senderId: this.instanceId,
      fencingToken: this.fencingToken,
      at: new Date().toISOString(),
      event,
    });
  }

  /**
   * Standby explicitly requests the latest leader sync snapshot for <10ms initial hydration.
   */
  requestStateSync(): void {
    this.broadcast({
      type: 'sync-request',
      senderId: this.instanceId,
      fencingToken: this.fencingToken,
      at: new Date().toISOString(),
    });
  }

  /**
   * Processes an incoming peer mesh message (exposed for deterministic multi-tab fencing tests).
   */
  handleIncomingMeshMessage(msg: MeshMessage): void {
    if (!msg || typeof msg.senderId !== 'string' || msg.senderId === this.instanceId) return;
    this.livePeers.set(msg.senderId, Date.now());

    if (msg.type === 'presence-ping') {
      this.broadcast({
        type: 'presence-pong',
        senderId: this.instanceId,
        fencingToken: this.fencingToken,
        at: new Date().toISOString(),
      });
      if (this.role === 'leader' && this.lastPublishedSync) {
        this.broadcast({
          type: 'state-sync',
          senderId: this.instanceId,
          fencingToken: this.fencingToken,
          at: new Date().toISOString(),
          sync: this.lastPublishedSync,
        });
      }
      this.callbacks?.onPeerTopologyChanged();
    } else if (msg.type === 'sync-request') {
      if (this.role === 'leader' && this.lastPublishedSync) {
        this.broadcast({
          type: 'state-sync',
          senderId: this.instanceId,
          fencingToken: this.fencingToken,
          at: new Date().toISOString(),
          sync: this.lastPublishedSync,
        });
      }
    } else if (msg.type === 'presence-pong') {
      this.callbacks?.onPeerTopologyChanged();
    } else if (msg.type === 'leader-heartbeat') {
      // Evaluate split-brain fencing BEFORE mutating local fencingToken!
      const prevToken = this.fencingToken;
      const incomingHigher = msg.fencingToken > prevToken;
      const equalTokenTieLoss =
        msg.fencingToken === prevToken && msg.senderId < this.instanceId;

      if (incomingHigher || equalTokenTieLoss) {
        this.leaderId = msg.senderId;
        this.fencingToken = msg.fencingToken;
        if (this.role === 'leader') {
          this.demoteToStandby();
          if (this.lockMechanism === 'web-locks') {
            this.queueBlockingWebLockWait();
          }
        }
      } else if (this.role === 'standby' && msg.fencingToken >= prevToken) {
        this.leaderId = msg.senderId;
        this.fencingToken = msg.fencingToken;
      }
      this.callbacks?.onPeerTopologyChanged();
    } else if (msg.type === 'state-sync' && msg.sync) {
      if (this.role === 'standby' && msg.fencingToken >= this.fencingToken) {
        this.leaderId = msg.senderId;
        this.fencingToken = msg.fencingToken;
        this.stateRevision = Math.max(this.stateRevision, msg.sync.stateRevision);
        this.syncedStandbyFrames += 1;
        this.callbacks?.onStateSyncReceived(msg.sync);
      }
    } else if (msg.type === 'verdant-event' && msg.event) {
      this.callbacks?.onPeerEventReceived(msg.event);
    }
  }

  private attachBroadcastChannel(): void {
    if (typeof BroadcastChannel === 'undefined') return;
    try {
      this.channel = new BroadcastChannel(CHANNEL_NAME);
      this.channel.onmessage = (ev: MessageEvent<MeshMessage>) => {
        this.handleIncomingMeshMessage(ev.data);
      };

      this.broadcast({
        type: 'presence-ping',
        senderId: this.instanceId,
        fencingToken: this.fencingToken,
        at: new Date().toISOString(),
      });
    } catch {
      this.channel = null;
    }
  }

  private attachStorageListener(): void {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    this.storageListener = (ev: StorageEvent) => {
      if (ev.key !== LEASE_STORAGE_KEY || !ev.newValue) return;
      if (this.lockMechanism === 'lease-heartbeat' && !this.stopped) {
        this.evaluateLeaseLeadership(true);
      }
    };
    window.addEventListener('storage', this.storageListener);
  }

  private attachUnloadListener(): void {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    this.unloadListener = () => {
      // Immediately release lock & expire lease on tab close for sub-second failover
      this.stop();
    };
    window.addEventListener('pagehide', this.unloadListener);
    window.addEventListener('beforeunload', this.unloadListener);
  }

  private broadcast(msg: MeshMessage): void {
    if (!this.channel) return;
    try {
      this.channel.postMessage(msg);
    } catch {
      // ignore detached channel
    }
  }

  getActiveTabsCount(): number {
    const cutoff = Date.now() - PEER_STALE_MS;
    for (const [id, seenAt] of this.livePeers) {
      if (seenAt < cutoff) this.livePeers.delete(id);
    }
    return 1 + this.livePeers.size;
  }

  getStatus(): ConcurrencyStatus {
    return {
      instanceId: this.instanceId,
      role: this.role,
      leaderId: this.leaderId,
      fencingToken: this.fencingToken,
      lockMechanism: this.lockMechanism,
      activeBrowserTabs: this.getActiveTabsCount(),
      stateRevision: this.stateRevision,
      slotOffsetMs: this.slotOffsetMs,
      failoversHandled: this.failoversHandled,
      syncedStandbyFrames: this.syncedStandbyFrames,
      crossBrowserYields: this.crossBrowserYields,
      lastHeartbeatAt: this.lastHeartbeatAt,
    };
  }
}
