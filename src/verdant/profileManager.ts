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
    // GitHub is a mirror, never a source: the pins are held but not compared until a Verdant-hosted
    // source of these registers is reachable from a browser.
    errorMessage: 'Pins held, not compared: no Verdant-hosted source for these registers is reachable from a browser yet.',
  };
}

const LOCAL_IDS_KEY = 'verdant-x:profile-ids:v1';
function readLocalIds(): string[] {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(LOCAL_IDS_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.startsWith('prof-')) : [];
  } catch {
    return [];
  }
}
function writeLocalIds(ids: string[]): void {
  try {
    globalThis.localStorage?.setItem(LOCAL_IDS_KEY, JSON.stringify(ids));
  } catch {
    // best effort
  }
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
          }, 20_000);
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

  /**
   * Every place a profile can be found: the registry database, its localStorage mirror, and the
   * sandbox databases themselves, so losing one record never loses a helper.
   */
  async loadProfileIds(): Promise<string[]> {
    const found = new Set<string>(readLocalIds());
    try {
      const dbs = (await globalThis.indexedDB?.databases?.()) ?? [];
      for (const d of dbs) {
        const m = /^verdant-helper-sandbox-(prof-[0-9a-f]+)$/.exec(d.name ?? '');
        if (m) found.add(m[1]);
      }
    } catch {
      // databases() is optional
    }
    for (const id of await this.loadRegistryIds()) found.add(id);
    this.memIds = [...found];
    return [...found];
  }

  private async loadRegistryIds(): Promise<string[]> {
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
    writeLocalIds(this.memIds);
    await this.ensureOpen();
    if (!this.db) return;
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = this.db!.transaction(REGISTRY_STORE, 'readwrite');
        tx.objectStore(REGISTRY_STORE).put(this.memIds, REGISTRY_IDS_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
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
    // Ask the browser not to evict this origin's storage under pressure (Storage Standard).
    void globalThis.navigator?.storage?.persist?.().catch(() => false);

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
      if (existing.invite.inviteId === inviteId && existing.needsRejoin()) {
        // An earlier attempt with this link never delivered its join request: replace it.
        await existing.destroySandbox();
        this.profiles.delete(existing.profileId);
        await this.registry.saveProfileIds([...this.profiles.keys()]);
        continue;
      }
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
    await Promise.race([
      this.registry.saveProfileIds([...this.profiles.keys()]),
      new Promise<void>((resolve) => setTimeout(resolve, 3_000)),
    ]);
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
