/**
 * Sandboxed Multi-Profile Manager
 *
 * Starts with ZERO profiles on cold boot (no fixed helper identity).
 * Profiles are created strictly when a human enters a signed VerdantUI helper join link/token.
 * Each profile runs inside its own completely sandboxed `SandboxedProfileRuntime` with its own
 * keys, IndexedDB database, peers, Spaces, Threads, witnesses, and Verdant Studio context pool.
 */

import type {
  HelperProfileSnapshot,
  ModelDriftReport,
  MultiProfileAppSnapshot,
} from '../types/container';
import {
  parseAndVerifyHelperInviteToken,
  type ParseHelperInviteResult,
} from './helperOnboarding';
import { intelligenceValidator } from './intelligenceValidator';
import {
  SandboxedProfileRuntime,
  type SandboxedProfileOptions,
} from './profileRuntime';
import { PINNED_UPSTREAM_REGISTERS } from './studioModelBundle';
import { wholeSpaceRewriter } from './wholeSpaceRewriter';

const REGISTRY_DB_NAME = 'verdant-helper-profile-registry-v1';
const REGISTRY_STORE = 'registry';
const REGISTRY_IDS_KEY = 'profile_ids_v1';

type SnapshotListener = (snapshot: MultiProfileAppSnapshot) => void;

function buildUncheckedDriftReport(): ModelDriftReport {
  return {
    checkedAt: null,
    checking: false,
    overallStatus: 'unchecked',
    inSyncCount: 0,
    driftedCount: 0,
    unreachableCount: 0,
    entries: PINNED_UPSTREAM_REGISTERS.map((r) => ({
      id: r.id,
      repo: r.repo,
      path: r.path,
      pinnedSha256: r.pinnedSha256,
      pinnedBytes: r.pinnedBytes,
      upstreamSha256: null,
      upstreamBytes: null,
      status: 'unchecked',
    })),
    errorMessage: null,
  };
}

class ProfileRegistryStorage {
  private memIds: string[] = [];
  private db: IDBDatabase | null = null;
  private openPromise: Promise<void> | null = null;

  private async ensureOpen(): Promise<void> {
    if (this.openPromise) return this.openPromise;
    this.openPromise = (async () => {
      if (typeof globalThis.indexedDB === 'undefined') return;
      try {
        this.db = await new Promise<IDBDatabase>((resolve, reject) => {
          let settled = false;
          const timer = setTimeout(() => {
            if (!settled) {
              settled = true;
              reject(new Error('Registry IDB timeout'));
            }
          }, 2_000);
          const req = globalThis.indexedDB.open(REGISTRY_DB_NAME, 1);
          req.onupgradeneeded = () => {
            const db = req.result;
            if (!db.objectStoreNames.contains(REGISTRY_STORE)) {
              db.createObjectStore(REGISTRY_STORE);
            }
          };
          req.onsuccess = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(req.result);
          };
          req.onerror = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(req.error ?? new Error('Registry IDB open failed'));
          };
        });
      } catch {
        this.db = null;
      }
    })();
    return this.openPromise;
  }

  async loadProfileIds(): Promise<string[]> {
    await this.ensureOpen();
    if (!this.db) return [...this.memIds];
    try {
      const saved = await new Promise<string[] | undefined>((resolve, reject) => {
        const tx = this.db!.transaction(REGISTRY_STORE, 'readonly');
        const req = tx.objectStore(REGISTRY_STORE).get(REGISTRY_IDS_KEY);
        req.onsuccess = () => resolve(req.result as string[] | undefined);
        req.onerror = () => reject(req.error);
      });
      if (Array.isArray(saved)) {
        this.memIds = saved.filter((id): id is string => typeof id === 'string' && id.length > 0);
      }
    } catch {
      // fall back to memIds
    }
    return [...this.memIds];
  }

  async saveProfileIds(ids: string[]): Promise<void> {
    this.memIds = [...new Set(ids)];
    await this.ensureOpen();
    if (!this.db) return;
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = this.db!.transaction(REGISTRY_STORE, 'readwrite');
        tx.objectStore(REGISTRY_STORE).put(this.memIds, REGISTRY_IDS_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch {
      // non-fatal
    }
  }
}

export type ProvisionJoinResult =
  | { readonly ok: true; readonly profile: HelperProfileSnapshot }
  | { readonly ok: false; readonly error: string };

export class ProfileSandboxManager {
  private readonly registry = new ProfileRegistryStorage();
  private readonly profiles = new Map<string, SandboxedProfileRuntime>();
  private readonly listeners = new Set<SnapshotListener>();

  private started = false;
  private snapshotVersion = 0;
  private modelDrift: ModelDriftReport = buildUncheckedDriftReport();
  private cachedSnapshot: MultiProfileAppSnapshot | null = null;

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;

    // 1. Run shared read-only Verdant Studio whole-space qualification & 8-proof ratchet
    await wholeSpaceRewriter.runFullQualification();
    // 1b. Run authoritative 6-facet intelligence validation & verified self-enhancement loop
    intelligenceValidator.runBootAssessmentAndEnhancement();
    this.invalidateAndEmit();

    // 2. Resume any previously provisioned sandboxed profiles (starts EMPTY on cold boot!)
    const savedIds = await this.registry.loadProfileIds();
    for (const profileId of savedIds) {
      const resumed = await SandboxedProfileRuntime.resumeFromSandbox(profileId, {
        onChange: () => this.invalidateAndEmit(),
      });
      if (resumed) {
        this.profiles.set(resumed.profileId, resumed);
      }
    }
    this.invalidateAndEmit();

    // 3. Background upstream 12-register model drift check (read-only)
    void this.checkUpstreamModelDrift();
  }

  private async checkUpstreamModelDrift(): Promise<void> {
    if (typeof window === 'undefined' || typeof fetch !== 'function') return;
    this.modelDrift = { ...this.modelDrift, checking: true };
    this.invalidateAndEmit();
    try {
      const res = await fetch('/api/verdant/model-drift', {
        method: 'GET',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as Partial<ModelDriftReport>;
      if (Array.isArray(data.entries)) {
        this.modelDrift = {
          checkedAt: typeof data.checkedAt === 'string' ? data.checkedAt : new Date().toISOString(),
          checking: false,
          overallStatus: data.overallStatus ?? 'in-sync',
          inSyncCount: Number(data.inSyncCount ?? 0),
          driftedCount: Number(data.driftedCount ?? 0),
          unreachableCount: Number(data.unreachableCount ?? 0),
          entries: data.entries,
          errorMessage: data.errorMessage ?? null,
        };
      } else {
        this.modelDrift = { ...this.modelDrift, checking: false };
      }
    } catch (err) {
      this.modelDrift = {
        ...this.modelDrift,
        checking: false,
        checkedAt: new Date().toISOString(),
        overallStatus: 'error',
        errorMessage: err instanceof Error ? err.message : 'Drift check failed',
      };
    }
    this.invalidateAndEmit();
  }

  /**
   * Parses & cryptographically verifies a human's VerdantUI join link/token, provisions a
   * brand-new completely sandboxed helper profile, and dispatches its signed join request
   * to the human's VerdantUI approval inbox.
   */
  async provisionFromJoinToken(
    rawToken: string,
    options: SandboxedProfileOptions = {},
  ): Promise<ProvisionJoinResult> {
    const parsed: ParseHelperInviteResult = parseAndVerifyHelperInviteToken(rawToken);
    if (!parsed.ok) {
      return { ok: false, error: parsed.reason };
    }

    const inviteId = parsed.payload.card.inviteId;
    for (const existing of this.profiles.values()) {
      if (existing.invite.inviteId === inviteId) {
        return {
          ok: false,
          error: `A sandboxed helper profile for invite ${inviteId} already exists (${existing.keys.label}).`,
        };
      }
    }

    const runtime = await SandboxedProfileRuntime.createFromInvite(parsed, {
      ...options,
      onChange: () => this.invalidateAndEmit(),
    });

    this.profiles.set(runtime.profileId, runtime);
    await this.registry.saveProfileIds([...this.profiles.keys()]);
    this.invalidateAndEmit();

    const wf = wholeSpaceRewriter.getStatus();
    return {
      ok: true,
      profile: runtime.getSnapshot(wf, this.modelDrift),
    };
  }

  getRuntime(profileId: string): SandboxedProfileRuntime | undefined {
    return this.profiles.get(profileId);
  }

  getSnapshot(): MultiProfileAppSnapshot {
    if (!this.cachedSnapshot) {
      const wf = wholeSpaceRewriter.getStatus();
      const profileSnapshots = [...this.profiles.values()]
        .map((p) => p.getSnapshot(wf, this.modelDrift))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      this.cachedSnapshot = {
        generatedAt: new Date().toISOString(),
        snapshotVersion: this.snapshotVersion,
        weightsFramework: wf,
        modelDrift: this.modelDrift,
        intelligenceAssessment: intelligenceValidator.getLatestReport(),
        profiles: profileSnapshots,
      };
    }
    return this.cachedSnapshot;
  }

  subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private invalidateAndEmit(): void {
    this.snapshotVersion += 1;
    this.cachedSnapshot = null;
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }
}

export const profileSandboxManager = new ProfileSandboxManager();
