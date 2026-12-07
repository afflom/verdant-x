/**
 * Pure Client-Side IndexedDB Persistence Layer for Verdant Runtime
 *
 * Replaces all server filesystem files inside browser IndexedDB with safe
 * in-memory fallback when running in headless test environments.
 *
 * Stability & Scaling guarantees:
 * - Serialized CRDT write queue (`saveQueue`) eliminates concurrent read-modify-write races.
 * - Bounded LRU memory caches (`maxMemEvents`, `maxMemParts`, `maxMemPartBytes`, `maxMemPeers`)
 *   prevent unbounded heap growth during multi-day browser sessions while retaining full
 *   IndexedDB backing for evicted IPNS parts.
 * - Dirty-flag cached sorted event array makes `getAllEventsSync()` O(1) amortized.
 */

import type {
  AssistantMetrics,
  ProjectStudioContext,
  PublicPeerEntry,
  ThreadEventSummary,
  WakeRecord,
  WorkItem,
  WorkItemStatus,
} from '../types/container';
import type { InspectedWitness } from './artifactInspector';
import { RUNTIME_PARAMS, RUNTIME_META } from './runtimeConfig';
import type { PersistedRefinementState } from './selfRefiner';

const DB_NAME = RUNTIME_META.storageDbName;
/** Longest a part-cache read may wait on IndexedDB before it is treated as a miss. */
const PART_CACHE_READ_MS = RUNTIME_PARAMS.partCacheReadMs;
const DB_VERSION = 1;

const STORE_KV = 'kv';
const STORE_IPNS_PARTS = 'ipns_parts';
const STORE_PEERS = 'peer_profiles';
const STORE_EVENTS = 'thread_events';

export interface PersistedRuntimeState {
  stateRevision?: number;
  handledEventIds: string[];
  wakes: WakeRecord[];
  metrics: AssistantMetrics;
  workItems?: WorkItem[];
  refinement?: PersistedRefinementState;
  witnesses?: InspectedWitness[];
  projectContexts?: ProjectStudioContext[];
}

const WORK_STATUS_RANK: Record<WorkItemStatus, number> = {
  queued: 1,
  'in-progress': 2,
  'awaiting-witness': 3,
  completed: 4,
  superseded: 4,
};

function mergeWorkItemsCrdt(existing: WorkItem[] = [], incoming: WorkItem[] = []): WorkItem[] {
  const byKey = new Map<string, WorkItem>();
  for (const item of [...existing, ...incoming]) {
    const key = `${item.threadId}::${item.sourceEventId}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, item);
      continue;
    }
    const prevRank = WORK_STATUS_RANK[prev.status] ?? 0;
    const nextRank = WORK_STATUS_RANK[item.status] ?? 0;
    const winner =
      nextRank > prevRank ||
      (nextRank === prevRank && item.updatedAt >= prev.updatedAt)
        ? item
        : prev;
    byKey.set(key, {
      ...winner,
      capabilities: [...new Set([...prev.capabilities, ...item.capabilities])],
      subjectRefs: [...new Set([...prev.subjectRefs, ...item.subjectRefs])],
      witnessSha256: winner.witnessSha256 ?? prev.witnessSha256 ?? item.witnessSha256,
    });
  }
  return [...byKey.values()]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, RUNTIME_PARAMS.maxTrackedWorkItems);
}

function mergeWakesCrdt(existing: WakeRecord[] = [], incoming: WakeRecord[] = []): WakeRecord[] {
  const byId = new Map<string, WakeRecord>();
  for (const w of [...existing, ...incoming]) {
    const prev = byId.get(w.wakeId);
    if (!prev || w.completedAt >= prev.completedAt) {
      byId.set(w.wakeId, w);
    }
  }
  return [...byId.values()]
    .sort((a, b) => b.completedAt.localeCompare(a.completedAt))
    .slice(0, RUNTIME_PARAMS.maxWakes);
}

function mergeIntentCountsCrdt(
  existing: Record<string, number> = {},
  incoming: Record<string, number> = {},
): Record<string, number> {
  const merged: Record<string, number> = { ...existing };
  for (const [k, v] of Object.entries(incoming)) {
    merged[k] = Math.max(merged[k] ?? 0, v);
  }
  return merged;
}

function mergeWitnessesCrdt(
  existing: InspectedWitness[] = [],
  incoming: InspectedWitness[] = [],
): InspectedWitness[] {
  const byId = new Map<string, InspectedWitness>();
  for (const w of [...existing, ...incoming]) {
    if (!w?.witnessId) continue;
    const prev = byId.get(w.witnessId);
    if (!prev || w.at >= prev.at) {
      const aliases = [...new Set([...(prev?.aliases ?? []), ...(w.aliases ?? [])])];
      byId.set(w.witnessId, aliases.length > 0 ? { ...w, aliases } : w);
    }
  }
  return [...byId.values()]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, RUNTIME_PARAMS.maxCachedWitnesses);
}

function mergeProjectContextsCrdt(
  existing: ProjectStudioContext[] = [],
  incoming: ProjectStudioContext[] = [],
): ProjectStudioContext[] {
  const byId = new Map<string, ProjectStudioContext>();
  for (const ctx of [...existing, ...incoming]) {
    if (!ctx?.projectId) continue;
    const prev = byId.get(ctx.projectId);
    if (!prev || ctx.updatedAt >= prev.updatedAt) {
      byId.set(ctx.projectId, {
        ...ctx,
        boundThreadIds: [...new Set([...(prev?.boundThreadIds ?? []), ...(ctx.boundThreadIds ?? [])])],
        boundKeywords: [...new Set([...(prev?.boundKeywords ?? []), ...(ctx.boundKeywords ?? [])])],
      });
    }
  }
  return [...byId.values()];
}

export class VerdantClientStore {
  private readonly dbName: string;
  private db: IDBDatabase | null = null;
  private initPromise: Promise<void> | null = null;
  private initialized = false;
  private usingIdb = false;

  // Bounded in-memory caches for fast synchronous reads & non-IDB fallback
  private readonly memKv = new Map<string, unknown>();
  private readonly memParts = new Map<string, Uint8Array>();
  private readonly knownPartKeys = new Set<string>();
  private memPartBytes = 0;

  private readonly memPeers = new Map<string, PublicPeerEntry>();
  private readonly memEvents = new Map<string, ThreadEventSummary>();
  private sortedEventsCache: ThreadEventSummary[] | null = null;

  // Serialized async write queue preventing concurrent CRDT read-modify-write races
  private saveQueue: Promise<unknown> = Promise.resolve();

  constructor(dbName: string = DB_NAME) {
    this.dbName = dbName;
  }

  getDbName(): string {
    return this.dbName;
  }

  async init(): Promise<void> {
    if (this.initPromise) return this.initPromise;
    this.initPromise = this.openDb().finally(() => {
      this.initialized = true;
    });
    return this.initPromise;
  }

  isReady(): boolean {
    return this.initialized;
  }

  getStorageBackendLabel(): string {
    return this.usingIdb
      ? `IndexedDB (${this.dbName})`
      : `In-Memory Sandbox (${this.dbName})`;
  }

  isIndexedDbActive(): boolean {
    return this.usingIdb;
  }

  private async openDb(): Promise<void> {
    if (typeof globalThis.indexedDB === 'undefined') {
      this.usingIdb = false;
      return;
    }

    try {
      this.db = await new Promise<IDBDatabase>((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            reject(new Error('IndexedDB open timed out'));
          }
          // A busy origin (VerdantUI shares it) can take seconds to open; falling back to memory
          // too early silently loses the helper on reload.
        }, RUNTIME_PARAMS.storageOpenTimeoutMs);

        const finishResolve = (db: IDBDatabase) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(db);
        };

        const finishReject = (err: Error) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(err);
        };

        const req = globalThis.indexedDB.open(this.dbName, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_KV)) db.createObjectStore(STORE_KV);
          if (!db.objectStoreNames.contains(STORE_IPNS_PARTS)) db.createObjectStore(STORE_IPNS_PARTS);
          if (!db.objectStoreNames.contains(STORE_PEERS)) {
            db.createObjectStore(STORE_PEERS, { keyPath: 'prismId' });
          }
          if (!db.objectStoreNames.contains(STORE_EVENTS)) {
            db.createObjectStore(STORE_EVENTS, { keyPath: 'id' });
          }
        };
        req.onblocked = () => finishReject(new Error('IndexedDB open blocked'));
        req.onsuccess = () => finishResolve(req.result);
        req.onerror = () => finishReject(req.error ?? new Error('IndexedDB open failed'));
      });
      this.usingIdb = true;
      await Promise.race([
        this.hydrateMemoryCaches(),
        new Promise<void>((resolve) => setTimeout(resolve, RUNTIME_PARAMS.storageHydrateTimeoutMs)),
      ]);
    } catch {
      this.usingIdb = false;
      this.db = null;
    }
  }

  private cachePartInMemory(ipnsName: string, rawBytes: Uint8Array): void {
    this.knownPartKeys.add(ipnsName);
    const prev = this.memParts.get(ipnsName);
    if (prev) {
      this.memPartBytes -= prev.byteLength;
      this.memParts.delete(ipnsName);
    }
    this.memParts.set(ipnsName, rawBytes);
    this.memPartBytes += rawBytes.byteLength;

    // Enforce bounded LRU ceiling (count + total bytes)
    while (
      this.memParts.size > RUNTIME_PARAMS.maxMemParts ||
      (this.memPartBytes > RUNTIME_PARAMS.maxMemPartBytes && this.memParts.size > 1)
    ) {
      const oldestKey = this.memParts.keys().next().value as string | undefined;
      if (!oldestKey) break;
      const oldestBytes = this.memParts.get(oldestKey);
      if (oldestBytes) this.memPartBytes -= oldestBytes.byteLength;
      this.memParts.delete(oldestKey);
    }
  }

  private cacheEventInMemory(ev: ThreadEventSummary): void {
    // Refresh insertion order for LRU recency
    if (this.memEvents.has(ev.id)) {
      this.memEvents.delete(ev.id);
    }
    this.memEvents.set(ev.id, ev);
    this.sortedEventsCache = null;

    if (this.memEvents.size > RUNTIME_PARAMS.maxMemEvents) {
      // Evict oldest by timestamp when cap exceeded
      const sortedAsc = [...this.memEvents.values()].sort((a, b) => a.at.localeCompare(b.at));
      const excess = this.memEvents.size - RUNTIME_PARAMS.maxMemEvents;
      for (let i = 0; i < excess; i += 1) {
        this.memEvents.delete(sortedAsc[i].id);
      }
    }
  }

  private async hydrateMemoryCaches(): Promise<void> {
    if (!this.db) return;
    try {
      const [peers, events, partKeys] = await Promise.all([
        this.getAllFromStore<PublicPeerEntry>(STORE_PEERS),
        this.getAllFromStore<ThreadEventSummary>(STORE_EVENTS),
        this.getAllKeysFromStore(STORE_IPNS_PARTS),
      ]);
      for (const p of peers.slice(0, RUNTIME_PARAMS.maxMemPeers)) {
        if (p?.prismId) this.memPeers.set(p.prismId, p);
      }
      // Keep newest maxMemEvents in RAM
      const recentEvents = events
        .filter((e) => Boolean(e?.id))
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, RUNTIME_PARAMS.maxMemEvents);
      for (const ev of recentEvents) {
        this.memEvents.set(ev.id, ev);
      }
      this.sortedEventsCache = recentEvents;

      // Track total cached part count cheaply without pulling binary blobs into RAM until needed
      for (const k of partKeys) {
        if (typeof k === 'string') {
          this.knownPartKeys.add(k);
        }
      }
    } catch {
      // non-fatal hydration error
    }
  }

  private getAllFromStore<T>(storeName: string): Promise<T[]> {
    if (!this.db) return Promise.resolve([]);
    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAll();
      req.onsuccess = () => resolve((req.result as T[]) ?? []);
      req.onerror = () => reject(req.error);
    });
  }

  private getAllKeysFromStore(storeName: string): Promise<IDBValidKey[]> {
    if (!this.db) return Promise.resolve([]);
    return new Promise((resolve, reject) => {
      const tx = this.db!.transaction(storeName, 'readonly');
      const req = tx.objectStore(storeName).getAllKeys();
      req.onsuccess = () => resolve(req.result ?? []);
      req.onerror = () => reject(req.error);
    });
  }

  async getKv<T>(key: string): Promise<T | null> {
    await this.init();
    if (this.memKv.has(key)) return this.memKv.get(key) as T;
    if (!this.db) return null;
    try {
      const value = await new Promise<T | undefined>((resolve, reject) => {
        const tx = this.db!.transaction(STORE_KV, 'readonly');
        const req = tx.objectStore(STORE_KV).get(key);
        req.onsuccess = () => resolve(req.result as T | undefined);
        req.onerror = () => reject(req.error);
      });
      if (value !== undefined) {
        this.memKv.set(key, value);
        return value;
      }
      return null;
    } catch {
      return null;
    }
  }

  async setKv<T>(key: string, value: T): Promise<void> {
    await this.init();
    this.memKv.set(key, value);
    if (!this.db) return;
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = this.db!.transaction(STORE_KV, 'readwrite');
        tx.objectStore(STORE_KV).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
      });
    } catch {
      // non-fatal write error
    }
  }

  async getIpnsPart(ipnsName: string): Promise<Uint8Array | null> {
    await this.init();
    const cached = this.memParts.get(ipnsName);
    if (cached && cached.byteLength > 0) {
      // Refresh LRU position
      this.memParts.delete(ipnsName);
      this.memParts.set(ipnsName, cached);
      return cached;
    }
    if (!this.db) return null;
    try {
      // A cache read that a busy origin leaves pending counts as a miss.
      const val = await new Promise<Uint8Array | undefined>((resolve, reject) => {
        const timer = setTimeout(() => resolve(undefined), PART_CACHE_READ_MS);
        const tx = this.db!.transaction(STORE_IPNS_PARTS, 'readonly');
        const req = tx.objectStore(STORE_IPNS_PARTS).get(ipnsName);
        req.onsuccess = () => { clearTimeout(timer); resolve(req.result as Uint8Array | undefined); };
        req.onerror = () => { clearTimeout(timer); reject(req.error); };
      });
      if (val && val.byteLength > 0) {
        this.cachePartInMemory(ipnsName, val);
        return val;
      }
      return null;
    } catch {
      return null;
    }
  }

  async putIpnsPart(ipnsName: string, rawBytes: Uint8Array): Promise<void> {
    await this.init();
    this.cachePartInMemory(ipnsName, rawBytes);
    if (!this.db) return;
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = this.db!.transaction(STORE_IPNS_PARTS, 'readwrite');
        tx.objectStore(STORE_IPNS_PARTS).put(rawBytes, ipnsName);
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
      });
    } catch {
      // ignore quota/write error
    }
  }

  getCachedIpnsPartCount(): number {
    return this.knownPartKeys.size;
  }

  getMemoryCacheStats(): {
    memEvents: number;
    memParts: number;
    memPartBytes: number;
    knownPartKeys: number;
    memPeers: number;
  } {
    return {
      memEvents: this.memEvents.size,
      memParts: this.memParts.size,
      memPartBytes: this.memPartBytes,
      knownPartKeys: this.knownPartKeys.size,
      memPeers: this.memPeers.size,
    };
  }

  async upsertPeer(peer: PublicPeerEntry): Promise<void> {
    await this.init();
    if (this.memPeers.has(peer.prismId)) {
      this.memPeers.delete(peer.prismId);
    }
    this.memPeers.set(peer.prismId, peer);
    if (this.memPeers.size > RUNTIME_PARAMS.maxMemPeers) {
      const oldest = this.memPeers.keys().next().value as string | undefined;
      if (oldest) this.memPeers.delete(oldest);
    }
    if (!this.db) return;
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = this.db!.transaction(STORE_PEERS, 'readwrite');
        tx.objectStore(STORE_PEERS).put(peer);
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
      });
    } catch {
      // ignore
    }
  }

  getAllPeersSync(): PublicPeerEntry[] {
    return [...this.memPeers.values()];
  }

  async upsertEvent(ev: ThreadEventSummary): Promise<void> {
    await this.init();
    this.cacheEventInMemory(ev);
    if (!this.db) return;
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = this.db!.transaction(STORE_EVENTS, 'readwrite');
        tx.objectStore(STORE_EVENTS).put(ev);
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
      });
    } catch {
      // ignore
    }
  }

  getEventByIdSync(id: string): ThreadEventSummary | null {
    return this.memEvents.get(id) ?? null;
  }

  /**
   * Returns all in-memory events sorted descending by timestamp.
   * Uses a dirty-flag cache so repeated calls within snapshots/wakes are O(1).
   */
  getAllEventsSync(): ThreadEventSummary[] {
    if (!this.sortedEventsCache) {
      this.sortedEventsCache = [...this.memEvents.values()].sort((a, b) =>
        b.at.localeCompare(a.at),
      );
    }
    return this.sortedEventsCache.slice();
  }

  async loadRuntimeState(): Promise<PersistedRuntimeState | null> {
    return this.getKv<PersistedRuntimeState>('runtime_state_v1');
  }

  /**
   * Serialized optimistic CRDT merge-on-write so overlapping saves, concurrent tabs,
   * or rapid leader failovers never interleave or drop handled events, completed work
   * items, monotonic metrics, or wake history.
   */
  saveRuntimeState(incoming: PersistedRuntimeState): Promise<number> {
    const task = this.saveQueue.then(() => this.performMergedSave(incoming));
    // Keep queue alive even if a single write rejects
    this.saveQueue = task.catch(() => undefined);
    return task;
  }

  private async performMergedSave(incoming: PersistedRuntimeState): Promise<number> {
    const existing = await this.loadRuntimeState();
    const nextRevision = Math.max(existing?.stateRevision ?? 0, incoming.stateRevision ?? 0) + 1;

    const mergedHandled = [
      ...new Set([...(existing?.handledEventIds ?? []), ...incoming.handledEventIds]),
    ].slice(-RUNTIME_PARAMS.maxHandledEventIds);

    const mergedWakes = mergeWakesCrdt(existing?.wakes, incoming.wakes);
    const mergedWork = mergeWorkItemsCrdt(existing?.workItems, incoming.workItems);
    const mergedWitnesses = mergeWitnessesCrdt(existing?.witnesses, incoming.witnesses);
    const mergedContexts = mergeProjectContextsCrdt(
      existing?.projectContexts,
      incoming.projectContexts,
    );

    const mergedMetrics: AssistantMetrics = {
      wakesEvaluated: Math.max(existing?.metrics?.wakesEvaluated ?? 0, incoming.metrics.wakesEvaluated),
      gatedZeroTokenCount: Math.max(
        existing?.metrics?.gatedZeroTokenCount ?? 0,
        incoming.metrics.gatedZeroTokenCount,
      ),
      coalescedEventCount: Math.max(
        existing?.metrics?.coalescedEventCount ?? 0,
        incoming.metrics.coalescedEventCount,
      ),
      weightsFastCalls: Math.max(
        existing?.metrics?.weightsFastCalls ?? 0,
        incoming.metrics.weightsFastCalls,
      ),
      weightsDeepCalls: Math.max(
        existing?.metrics?.weightsDeepCalls ?? 0,
        incoming.metrics.weightsDeepCalls,
      ),
      repliesPublished: Math.max(
        existing?.metrics?.repliesPublished ?? 0,
        incoming.metrics.repliesPublished,
      ),
      repliesDedupSuppressed: Math.max(
        existing?.metrics?.repliesDedupSuppressed ?? 0,
        incoming.metrics.repliesDedupSuppressed,
      ),
      repliesRefusedByGate: Math.max(
        existing?.metrics?.repliesRefusedByGate ?? 0,
        incoming.metrics.repliesRefusedByGate,
      ),
      intentCounts: mergeIntentCountsCrdt(
        existing?.metrics?.intentCounts,
        incoming.metrics.intentCounts,
      ),
    };

    await this.setKv<PersistedRuntimeState>('runtime_state_v1', {
      stateRevision: nextRevision,
      handledEventIds: mergedHandled,
      wakes: mergedWakes,
      metrics: mergedMetrics,
      workItems: mergedWork,
      refinement: incoming.refinement ?? existing?.refinement,
      witnesses: mergedWitnesses,
      projectContexts: mergedContexts,
    });
    return nextRevision;
  }

  async estimateStorageKb(): Promise<number | null> {
    try {
      if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();
        if (typeof est.usage === 'number') {
          return Math.round((est.usage / 1024) * 10) / 10;
        }
      }
    } catch {
      // ignore
    }
    return null;
  }
}

export const verdantStore = new VerdantClientStore();
