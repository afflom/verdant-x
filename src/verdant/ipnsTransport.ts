/**
 * Pure Client-Side Browser IPNS Transport for Verdant
 *
 * Communicates directly from the browser over HTTPS CORS with configurable
 * IPNS routers defined in `runtimeConfig.ts`.
 *
 * Scaling & Resilience features:
 * - O(1) lookup-table RFC 4648 base32 decoder (zero Node Buffer).
 * - Bounded concurrency worker pool (`pollPeersWithConcurrency`) preventing browser socket exhaustion.
 * - Per-peer exponential backoff circuit breaker so offline peers don't stall poll cycles.
 * - Live router health scoring & automatic ordering.
 * - In-flight promise deduplication for immutable IPNS parts.
 */

import {
  IPNS_ROUTERS,
  RUNTIME_PARAMS,
  type IpnsRouterConfig,
} from './runtimeConfig';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { verdantStore, type VerdantClientStore } from './verdantStore';
import { verifyEnvelope2Authentic, verifyIpnsV2Record } from './wireVerify';

const BASE32_ALPHA = 'abcdefghijklmnopqrstuvwxyz234567';
const BASE32_LOOKUP = new Int8Array(128).fill(-1);
for (let i = 0; i < BASE32_ALPHA.length; i += 1) {
  BASE32_LOOKUP[BASE32_ALPHA.charCodeAt(i)] = i;
}

const textDecoder = new TextDecoder();

export interface IpnsPartRef {
  ipns: string;
}

export interface DecodedVerdantEnvelope {
  envelopeId: string;
  sequence: number;
  issuedAt: string;
  digest: string;
  senderPrismId?: string;
  destinationKeyId?: string;
  /** P-256 key that signed this envelope, set only after the signature verified. */
  signerKey?: { x?: string; y?: string };
  payload?: {
    seq?: number;
    relayPayload?: Record<string, unknown>;
    relayPayloadRef?: {
      parts?: IpnsPartRef[];
      totalBytes?: number;
      bytes?: number;
      sha256?: string;
    };
    prev?: {
      seq?: number;
      id?: string;
      digest?: string;
      parts?: IpnsPartRef[];
    };
  };
}

export interface PeerMailboxPollResult {
  peerPrismId: string;
  peerLabel: string;
  ipnsMailbox: string;
  ok: boolean;
  skippedByCircuit?: boolean;
  durationMs: number;
  envelope: DecodedVerdantEnvelope | null;
  relayPayload: Record<string, unknown> | null;
  partsResolved: number;
  cacheHits: number;
  cacheMisses: number;
  error?: string;
}

interface RouterHealthState {
  successes: number;
  failures: number;
  consecutiveFailures: number;
  ewmaMs: number;
}

interface PeerCircuitState {
  consecutiveFailures: number;
  nextEligibleAtMs: number;
  lastError: string | null;
}

const routerHealth = new Map<string, RouterHealthState>();
const peerCircuits = new Map<string, PeerCircuitState>();
const inFlightParts = new Map<string, Promise<{ bytes: Uint8Array | null; cacheHit: boolean }>>();

function getRouterState(id: string): RouterHealthState {
  let st = routerHealth.get(id);
  if (!st) {
    st = { successes: 0, failures: 0, consecutiveFailures: 0, ewmaMs: RUNTIME_PARAMS.ewmaSeedMs };
    routerHealth.set(id, st);
  }
  return st;
}

function recordRouterOutcome(id: string, ok: boolean, durationMs: number): void {
  const st = getRouterState(id);
  if (ok) {
    st.successes += 1;
    st.consecutiveFailures = 0;
    st.ewmaMs = Math.round(st.ewmaMs * 0.7 + durationMs * 0.3);
  } else {
    st.failures += 1;
    st.consecutiveFailures += 1;
  }
}

function getOrderedRouters(): IpnsRouterConfig[] {
  return [...IPNS_ROUTERS].sort((a, b) => {
    const ha = getRouterState(a.id);
    const hb = getRouterState(b.id);
    if (ha.consecutiveFailures !== hb.consecutiveFailures) {
      return ha.consecutiveFailures - hb.consecutiveFailures;
    }
    return ha.ewmaMs - hb.ewmaMs;
  });
}

function buildCircuitKey(prismId: string, scopeKey: string): string {
  return `${scopeKey}::${prismId}`;
}

export function isPeerCircuitOpen(
  prismId: string,
  nowMs = Date.now(),
  scopeKey = 'default',
): boolean {
  const st = peerCircuits.get(buildCircuitKey(prismId, scopeKey));
  if (!st) return false;
  return st.consecutiveFailures >= RUNTIME_PARAMS.circuitBreakerFailureThreshold && nowMs < st.nextEligibleAtMs;
}

export function recordPeerPollOutcome(
  prismId: string,
  ok: boolean,
  error?: string,
  nowMs = Date.now(),
  scopeKey = 'default',
): void {
  const key = buildCircuitKey(prismId, scopeKey);
  if (ok) {
    peerCircuits.delete(key);
    return;
  }
  const prev = peerCircuits.get(key) ?? {
    consecutiveFailures: 0,
    nextEligibleAtMs: 0,
    lastError: null,
  };
  const nextFailures = prev.consecutiveFailures + 1;
  let nextEligibleAtMs = 0;
  if (nextFailures >= RUNTIME_PARAMS.circuitBreakerFailureThreshold) {
    const exponent = Math.min(4, nextFailures - RUNTIME_PARAMS.circuitBreakerFailureThreshold);
    const backoff = Math.min(
      RUNTIME_PARAMS.circuitBreakerMaxBackoffMs,
      RUNTIME_PARAMS.circuitBreakerBaseBackoffMs * 2 ** exponent,
    );
    nextEligibleAtMs = nowMs + backoff;
  }
  peerCircuits.set(key, {
    consecutiveFailures: nextFailures,
    nextEligibleAtMs,
    lastError: error ?? 'poll failed',
  });
}

export function clearPeerCircuitsForTest(): void {
  peerCircuits.clear();
  routerHealth.clear();
}

export function getOpenCircuitCount(nowMs = Date.now(), scopeKey?: string): number {
  let count = 0;
  const prefix = scopeKey ? `${scopeKey}::` : null;
  for (const [key, st] of peerCircuits.entries()) {
    if (prefix && !key.startsWith(prefix)) continue;
    if (st.consecutiveFailures >= RUNTIME_PARAMS.circuitBreakerFailureThreshold && nowMs < st.nextEligibleAtMs) {
      count += 1;
    }
  }
  return count;
}

function base32Decode(str: string): Uint8Array {
  let bits = 0;
  let val = 0;
  const out = new Uint8Array(Math.floor((str.length * 5) / 8) + 1);
  let outIdx = 0;
  for (let idx = 0; idx < str.length; idx += 1) {
    const code = str.charCodeAt(idx);
    if (code >= 128) continue;
    const i = BASE32_LOOKUP[code];
    if (i < 0) continue;
    val = (val << 5) | i;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out[outIdx++] = (val >> bits) & 0xff;
    }
  }
  return out.subarray(0, outIdx);
}

function bytesToLatin1(bytes: Uint8Array): string {
  let s = '';
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, Math.min(i + chunk, bytes.length));
    s += String.fromCharCode(...slice);
  }
  return s;
}

function concatUint8Arrays(arrays: Uint8Array[]): Uint8Array {
  const total = arrays.reduce((sum, a) => sum + a.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.byteLength;
  }
  return out;
}

/**
 * Extracts inline CID identity bytes embedded inside a signed IPNS protobuf record.
 */
export function decodeIpnsRecordPayload(rawRecord: Uint8Array | null): Uint8Array | null {
  if (!rawRecord || rawRecord.byteLength === 0) return null;
  const latin1 = bytesToLatin1(rawRecord);
  const match = latin1.match(/\/ipfs\/(b[a-z2-7]+)/);
  if (!match) return null;

  const cidBytes = base32Decode(match[1].slice(1));
  let offset = 0;
  // Skip CID version, codec, and multihash code varints (3 varints)
  for (let k = 0; k < 3; k += 1) {
    while (offset < cidBytes.length && (cidBytes[offset] & 0x80) !== 0) {
      offset += 1;
    }
    offset += 1;
  }

  let length = 0;
  let shift = 0;
  while (offset < cidBytes.length) {
    const b = cidBytes[offset++];
    length |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) break;
    shift += 7;
  }

  if (offset + length > cidBytes.length) return null;
  return cidBytes.subarray(offset, offset + length);
}

const HEAD_FRESHNESS_GRACE_MS = RUNTIME_PARAMS.headFreshnessGraceMs;
function inlineIpfsValue(bytes: Uint8Array): string | null {
  let latin1 = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    latin1 += String.fromCharCode(...bytes.subarray(i, Math.min(i + 8192, bytes.length)));
  }
  return latin1.match(/\/ipfs\/b[a-z2-7]+/)?.[0] ?? null;
}

/** The signed envelope names its chunked payload by size and SHA-256; refuse bytes that differ. */
function payloadMatchesRef(
  payload: Uint8Array,
  ref: { sha256?: string; bytes?: number; totalBytes?: number },
): boolean {
  const size = ref.bytes ?? ref.totalBytes;
  if (typeof size === 'number' && size !== payload.length) return false;
  if (typeof ref.sha256 === 'string' && ref.sha256 !== bytesToHex(sha256(payload))) return false;
  return true;
}

/**
 * Lets the in-app self-test answer the Delegated Routing requests of its own loopback mailboxes.
 * An override returns a Response for names it owns and null for everything else, which then goes to
 * the network unchanged, so real profiles are never affected while it is installed.
 */
export interface RouterActivityEntry {
  readonly at: number;
  readonly method: string;
  readonly name: string;
  readonly outcome: string;
  readonly ms: number;
}
const routerActivity: RouterActivityEntry[] = [];
const routerActivityListeners = new Set<() => void>();
let routerActivitySnapshot: readonly RouterActivityEntry[] = [];
export function subscribeRouterActivity(listener: () => void): () => void {
  routerActivityListeners.add(listener);
  return () => routerActivityListeners.delete(listener);
}
export function getRouterActivity(): readonly RouterActivityEntry[] {
  return routerActivitySnapshot;
}
function noteRouterActivity(entry: RouterActivityEntry): void {
  routerActivity.push(entry);
  if (routerActivity.length > 12) routerActivity.shift();
  routerActivitySnapshot = [...routerActivity];
  for (const l of routerActivityListeners) l();
}

type RouterFetchOverride = (url: string, init?: RequestInit) => Promise<Response | null>;
let routerFetchOverride: RouterFetchOverride | null = null;
export function setRouterFetchOverride(fn: RouterFetchOverride | null): void {
  routerFetchOverride = fn;
}
async function routerFetch(url: string, init?: RequestInit): Promise<Response> {
  const method = init?.method ?? 'GET';
  const name = (/\/ipns\/([^?]+)/.exec(url)?.[1] ?? url).slice(0, 14);
  const start = performance.now();
  try {
    const hit = routerFetchOverride ? await routerFetchOverride(url, init) : null;
    const res = hit ?? (await fetch(url, init));
    noteRouterActivity({ at: Date.now(), method, name, outcome: `HTTP ${res.status}`, ms: performance.now() - start });
    return res;
  } catch (err) {
    const aborted = err instanceof DOMException && err.name === 'AbortError';
    noteRouterActivity({
      at: Date.now(), method, name,
      outcome: aborted ? 'no answer (timed out)' : `blocked or unreachable (${err instanceof Error ? err.message : 'error'})`,
      ms: performance.now() - start,
    });
    throw err;
  }
}

async function fetchIpnsRecordFromRouter(
  router: IpnsRouterConfig,
  encodedName: string,
  timeoutMs: number,
): Promise<Uint8Array> {
  const start = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // The public router's CDN serves a record from cache for a long while after a newer sequence is
    // accepted, so a mailbox update would never be seen; a per-request query value bypasses that cache.
    const getUrl = `${router.buildGetUrl(encodedName)}?cb=${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const res = await routerFetch(getUrl, {
      method: 'GET',
      headers: { Accept: 'application/vnd.ipfs.ipns-record' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const inline = inlineIpfsValue(bytes);
    if (!inline || !decodeIpnsRecordPayload(bytes)) {
      throw new Error('Malformed IPNS inline payload');
    }
    const authentic = verifyIpnsV2Record(decodeURIComponent(encodedName), bytes, inline);
    if (!authentic.ok) {
      throw new Error(`Rejected IPNS record: ${authentic.reason}`);
    }
    recordRouterOutcome(router.id, true, performance.now() - start);
    return bytes;
  } catch (err) {
    recordRouterOutcome(router.id, false, performance.now() - start);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function extractIssuedAtFromRecord(bytes: Uint8Array): string {
  const payloadBytes = decodeIpnsRecordPayload(bytes);
  if (!payloadBytes) return '';
  try {
    const env = JSON.parse(textDecoder.decode(payloadBytes)) as { issuedAt?: string };
    return typeof env.issuedAt === 'string' ? env.issuedAt : '';
  } catch {
    return '';
  }
}

async function raceDirectRoutersForHead(
  routers: IpnsRouterConfig[],
  encodedName: string,
  timeoutMs: number,
): Promise<Uint8Array | null> {
  return new Promise<Uint8Array | null>((resolve) => {
    let settledCount = 0;
    let resolved = false;
    let bestRecord: Uint8Array | null = null;
    let bestIssuedAt = '';
    let graceTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = () => {
      if (resolved) return;
      resolved = true;
      if (graceTimer) clearTimeout(graceTimer);
      resolve(bestRecord);
    };

    for (const router of routers) {
      fetchIpnsRecordFromRouter(router, encodedName, timeoutMs)
        .then(
          (bytes) => {
            const issuedAt = extractIssuedAtFromRecord(bytes);
            if (!bestRecord || issuedAt > bestIssuedAt) {
              bestRecord = bytes;
              bestIssuedAt = issuedAt;
            }
            if (!graceTimer && !resolved) {
              graceTimer = setTimeout(finish, HEAD_FRESHNESS_GRACE_MS);
            }
          },
          () => {
            // router failed or timed out
          },
        )
        .finally(() => {
          settledCount += 1;
          if (settledCount === routers.length) {
            finish();
          }
        });
    }
  });
}

export async function fetchIpnsRawRecord(
  ipnsName: string,
  isHead: boolean,
  store: VerdantClientStore = verdantStore,
): Promise<{ bytes: Uint8Array | null; cacheHit: boolean }> {
  const flightKey = `${store.getDbName()}:${ipnsName}`;
  if (!isHead) {
    const cached = await store.getIpnsPart(ipnsName);
    if (cached && cached.byteLength > 0) {
      return { bytes: cached, cacheHit: true };
    }
    const existingFlight = inFlightParts.get(flightKey);
    if (existingFlight) {
      return existingFlight;
    }
  }

  const encoded = encodeURIComponent(ipnsName);
  const routers = getOrderedRouters();
  const timeoutMs = RUNTIME_PARAMS.ipnsFetchTimeoutMs;

  if (!isHead) {
    const flight = (async () => {
      try {
        const record: Uint8Array | null = await Promise.any(
          routers.map((r) => fetchIpnsRecordFromRouter(r, encoded, timeoutMs)),
        ).catch(() => null);
        if (record) {
          // The part cache is an optimisation: never wait on storage to hand the bytes back.
          void store.putIpnsPart(ipnsName, record).catch(() => undefined);
          return { bytes: record, cacheHit: false };
        }
        return { bytes: null, cacheHit: false };
      } catch {
        return { bytes: null, cacheHit: false };
      } finally {
        inFlightParts.delete(flightKey);
      }
    })();
    inFlightParts.set(flightKey, flight);
    return flight;
  }

  // Mutable mailbox head: race the public Delegated Routing V1 routers (CORS-enabled) with a
  // short freshness grace window and take the newest record.
  const directRecord = await raceDirectRoutersForHead(routers, encoded, timeoutMs);
  return { bytes: directRecord, cacheHit: false };
}

export async function resolveIpnsParts(
  parts: IpnsPartRef[],
  store: VerdantClientStore = verdantStore,
): Promise<{ payload: Uint8Array | null; cacheHits: number; cacheMisses: number }> {
  const chunks = new Array<Uint8Array>(parts.length);
  let cacheHits = 0;
  let cacheMisses = 0;

  const batchSize = RUNTIME_PARAMS.ipnsPartBatchSize;
  for (let i = 0; i < parts.length; i += batchSize) {
    const slice = parts.slice(i, i + batchSize);
    const resolved = await Promise.all(
      slice.map(async (part) => {
        const { bytes, cacheHit } = await fetchIpnsRawRecord(part.ipns, false, store);
        if (cacheHit) cacheHits += 1;
        else cacheMisses += 1;
        return decodeIpnsRecordPayload(bytes);
      }),
    );

    for (let j = 0; j < resolved.length; j += 1) {
      const decoded = resolved[j];
      if (!decoded) {
        return { payload: null, cacheHits, cacheMisses };
      }
      chunks[i + j] = decoded;
    }
  }

  return { payload: concatUint8Arrays(chunks), cacheHits, cacheMisses };
}

/**
 * Direct browser CORS PUT to a write-capable IPNS router for publishing signed IPNS records
 * without any local Kubo daemon or Node proxy.
 */
const PUT_TIMEOUT_MS = RUNTIME_PARAMS.ipnsPutTimeoutMs;

export async function publishIpnsRecordDirect(
  ipnsName: string,
  signedRecordBytes: Uint8Array,
): Promise<{ ok: boolean; status: number }> {
  const putRouter = IPNS_ROUTERS.find((r) => typeof r.buildPutUrl === 'function');
  if (!putRouter?.buildPutUrl) {
    return { ok: false, status: 503 };
  }
  const encoded = encodeURIComponent(ipnsName);
  const body = new Uint8Array(signedRecordBytes.byteLength);
  body.set(signedRecordBytes);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PUT_TIMEOUT_MS);
  try {
    const res = await routerFetch(putRouter.buildPutUrl(encoded), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/vnd.ipfs.ipns-record' },
      body,
      signal: controller.signal,
    });
    return { ok: res.ok, status: res.status };
  } finally {
    clearTimeout(timer);
  }
}

/** Publishes a signed IPNS V2 record straight to the public Delegated Routing V1 router (CORS PUT). */
export async function publishIpnsRecordReliable(
  ipnsName: string,
  signedRecordBytes: Uint8Array,
): Promise<{ ok: boolean; status: number }> {
  let last = { ok: false, status: 503 };
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      last = await publishIpnsRecordDirect(ipnsName, signedRecordBytes);
      // A record the router accepted, or refused outright (4xx), will not change on retry.
      if (last.ok || (last.status >= 400 && last.status < 500)) return last;
    } catch {
      last = { ok: false, status: 503 };
    }
  }
  return last;
}

export async function pollPeerMailboxDirect(
  peer: {
    prismId: string;
    label: string;
    ipnsMailbox: string;
    /** P-256 key this peer is pinned to (the owner, from the signed invite), when known. */
    pinnedKey?: { x?: string; y?: string };
  },
  store: VerdantClientStore = verdantStore,
): Promise<PeerMailboxPollResult> {
  const start = performance.now();
  let cacheHits = 0;
  let cacheMisses = 0;

  try {
    const { bytes } = await fetchIpnsRawRecord(peer.ipnsMailbox, true, store);
    const payloadBytes = decodeIpnsRecordPayload(bytes);
    if (!payloadBytes) {
      return {
        peerPrismId: peer.prismId,
        peerLabel: peer.label,
        ipnsMailbox: peer.ipnsMailbox,
        ok: false,
        durationMs: Math.round(performance.now() - start),
        envelope: null,
        relayPayload: null,
        partsResolved: 0,
        cacheHits,
        cacheMisses,
        error: 'IPNS head unavailable or unparseable',
      };
    }

    const rawEnv = JSON.parse(textDecoder.decode(payloadBytes)) as {
      id?: string;
      envelopeId?: string;
      sequence?: number;
      seq?: number;
      issuedAt?: string;
      digest?: string;
      senderPrismId?: string;
      destinationKeyId?: string;
      payload?: DecodedVerdantEnvelope['payload'];
    };

    const inferredSeq =
      typeof rawEnv.sequence === 'number'
        ? rawEnv.sequence
        : typeof rawEnv.seq === 'number'
          ? rawEnv.seq
          : typeof rawEnv.payload?.seq === 'number'
            ? rawEnv.payload.seq
            : typeof rawEnv.payload?.prev?.seq === 'number'
              ? rawEnv.payload.prev.seq + 1
              : 1;

    const authentic = verifyEnvelope2Authentic(rawEnv, {
      expectedSender: peer.prismId,
      pinnedKey: peer.pinnedKey,
    });
    if (!authentic.ok) {
      return {
        peerPrismId: peer.prismId,
        peerLabel: peer.label,
        ipnsMailbox: peer.ipnsMailbox,
        ok: false,
        durationMs: Math.round(performance.now() - start),
        envelope: null,
        relayPayload: null,
        partsResolved: 0,
        cacheHits,
        cacheMisses,
        error: `Rejected envelope: ${authentic.reason}`,
      };
    }

    const envelope: DecodedVerdantEnvelope = {
      signerKey: authentic.signerKey,
      envelopeId: rawEnv.envelopeId ?? rawEnv.id ?? 'env-unknown',
      sequence: inferredSeq,
      issuedAt: rawEnv.issuedAt ?? new Date().toISOString(),
      digest: rawEnv.digest ?? '',
      senderPrismId: rawEnv.senderPrismId,
      destinationKeyId: rawEnv.destinationKeyId,
      payload: rawEnv.payload,
    };

    let relayPayload: Record<string, unknown> | null = envelope.payload?.relayPayload ?? null;
    let partsResolved = 0;

    if (!relayPayload && Array.isArray(envelope.payload?.relayPayloadRef?.parts)) {
      const parts = envelope.payload!.relayPayloadRef!.parts!;
      if (parts.length > 0 && parts.length <= RUNTIME_PARAMS.ipnsMaxPartsPerEnvelope) {
        const res = await resolveIpnsParts(parts, store);
        cacheHits += res.cacheHits;
        cacheMisses += res.cacheMisses;
        if (res.payload && payloadMatchesRef(res.payload, envelope.payload!.relayPayloadRef!)) {
          partsResolved = parts.length;
          try {
            relayPayload = JSON.parse(textDecoder.decode(res.payload)) as Record<string, unknown>;
          } catch {
            relayPayload = null;
          }
        }
      }
    }

    return {
      peerPrismId: peer.prismId,
      peerLabel: peer.label,
      ipnsMailbox: peer.ipnsMailbox,
      ok: true,
      durationMs: Math.round(performance.now() - start),
      envelope,
      relayPayload,
      partsResolved,
      cacheHits,
      cacheMisses,
    };
  } catch (err) {
    return {
      peerPrismId: peer.prismId,
      peerLabel: peer.label,
      ipnsMailbox: peer.ipnsMailbox,
      ok: false,
      durationMs: Math.round(performance.now() - start),
      envelope: null,
      relayPayload: null,
      partsResolved: 0,
      cacheHits,
      cacheMisses,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/**
 * Bounded concurrency peer polling pool with per-peer circuit breaker protection.
 * Prevents saturating browser HTTP/2 connection limits as the Verdant peer mesh grows.
 */
export async function pollPeersWithConcurrency(
  peers: Array<{ prismId: string; label: string; ipnsMailbox: string; pinnedKey?: { x?: string; y?: string } }>,
  concurrencyLimit: number = RUNTIME_PARAMS.maxConcurrentPeerPolls,
  store: VerdantClientStore = verdantStore,
): Promise<PeerMailboxPollResult[]> {
  const results = new Array<PeerMailboxPollResult>(peers.length);
  const limit = Math.max(1, Math.min(concurrencyLimit, peers.length || 1));
  const scopeKey = store.getDbName();
  let cursor = 0;

  const worker = async () => {
    while (cursor < peers.length) {
      const idx = cursor;
      cursor += 1;
      const peer = peers[idx];

      // The owner (pinned by the signed invite) is never backed off: its approvals and revocations
      // must always be seen, so a refused record cannot make the helper deaf to its owner.
      const isOwner = Boolean(peer.pinnedKey);
      if (!isOwner && isPeerCircuitOpen(peer.prismId, Date.now(), scopeKey)) {
        results[idx] = {
          peerPrismId: peer.prismId,
          peerLabel: peer.label,
          ipnsMailbox: peer.ipnsMailbox,
          ok: false,
          skippedByCircuit: true,
          durationMs: 0,
          envelope: null,
          relayPayload: null,
          partsResolved: 0,
          cacheHits: 0,
          cacheMisses: 0,
          error: 'Circuit breaker backoff active',
        };
        continue;
      }

      const res = await pollPeerMailboxDirect(peer, store);
      // Only transport failures open the circuit; a refused (inauthentic) record is not one.
      const refused = /Rejected/.test(res.error ?? '');
      if (!isOwner) recordPeerPollOutcome(peer.prismId, res.ok || refused, res.error, Date.now(), scopeKey);
      results[idx] = res;
    }
  };

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}

/**
 * Walks `envelope.payload.prev.parts` backwards up to `maxDepth` unseen envelopes
 * so multi-message bursts from an active peer between poll intervals are never dropped.
 */
export async function resolvePrevEnvelopes(
  headResult: PeerMailboxPollResult,
  seenEnvelopeIds: Set<string>,
  maxDepth = 3,
  store: VerdantClientStore = verdantStore,
): Promise<PeerMailboxPollResult[]> {
  return (await walkPrevChain(headResult, seenEnvelopeIds, { maxDepth, store })).chain;
}

/** How a walk back through a mailbox's `prev` chain ended. */
export type PrevWalkEnd = 'chain-start' | 'seen' | 'before-window' | 'depth' | 'unreadable' | 'found';

/**
 * Walks a mailbox's `prev` chain back from its head until it meets an envelope already
 * processed, the start of the chain, or one issued before `notBeforeMs`. Every unseen
 * envelope in between is returned oldest-first, so an approval followed by any number of
 * other messages is still reached. `end` says why the walk stopped; 'unreadable' means a
 * link could not be fetched or verified and the caller should retry before marking
 * anything newer as processed.
 */
export async function walkPrevChain(
  headResult: PeerMailboxPollResult,
  seenEnvelopeIds: Set<string>,
  opts: {
    maxDepth: number;
    notBeforeMs?: number;
    store?: VerdantClientStore;
    /** Called after each envelope read, so a caller can tell a slow walk from a stalled one. */
    onProgress?: () => void;
    /** Stop once an envelope satisfying this is reached (it is included). */
    until?: (item: PeerMailboxPollResult) => boolean;
  },
): Promise<{ chain: PeerMailboxPollResult[]; end: PrevWalkEnd }> {
  const store = opts.store ?? verdantStore;
  const chain: PeerMailboxPollResult[] = [];
  let cursor = headResult.envelope;
  let end: PrevWalkEnd = 'depth';

  for (let depth = 0; depth < opts.maxDepth; depth += 1) {
    const prev = cursor?.payload?.prev;
    if (!prev?.parts || prev.parts.length === 0) { end = 'chain-start'; break; }
    if (prev.id && seenEnvelopeIds.has(prev.id)) { end = 'seen'; break; }

    const start = performance.now();
    const resolved = await resolveIpnsParts(prev.parts, store);
    if (!resolved.payload) { end = 'unreadable'; break; }

    try {
      const rawEnv = JSON.parse(textDecoder.decode(resolved.payload)) as {
        id?: string;
        envelopeId?: string;
        sequence?: number;
        seq?: number;
        issuedAt?: string;
        digest?: string;
        senderPrismId?: string;
        destinationKeyId?: string;
        payload?: DecodedVerdantEnvelope['payload'];
      };
      const prevAuth = verifyEnvelope2Authentic(rawEnv, {
        expectedSender: headResult.peerPrismId,
        pinnedKey: headResult.envelope?.signerKey,
      });
      if (!prevAuth.ok) { end = 'unreadable'; break; }
      const envId = rawEnv.envelopeId ?? rawEnv.id ?? prev.id ?? 'env-prev';
      if (seenEnvelopeIds.has(envId)) { end = 'seen'; break; }
      const issuedMs = Date.parse(rawEnv.issuedAt ?? '');
      if (opts.notBeforeMs !== undefined && Number.isFinite(issuedMs) && issuedMs < opts.notBeforeMs) {
        end = 'before-window';
        break;
      }

      const env: DecodedVerdantEnvelope = {
        signerKey: prevAuth.signerKey,
        envelopeId: envId,
        sequence:
          typeof rawEnv.sequence === 'number'
            ? rawEnv.sequence
            : typeof rawEnv.seq === 'number'
              ? rawEnv.seq
              : prev.seq ?? Math.max(1, (cursor?.sequence ?? 2) - 1),
        issuedAt: rawEnv.issuedAt ?? new Date().toISOString(),
        digest: rawEnv.digest ?? prev.digest ?? '',
        senderPrismId: rawEnv.senderPrismId ?? headResult.peerPrismId,
        destinationKeyId: rawEnv.destinationKeyId,
        payload: rawEnv.payload,
      };

      let relayPayload: Record<string, unknown> | null = env.payload?.relayPayload ?? null;
      let partsResolved = prev.parts.length;
      let cacheHits = resolved.cacheHits;
      let cacheMisses = resolved.cacheMisses;

      if (!relayPayload && Array.isArray(env.payload?.relayPayloadRef?.parts)) {
        const parts = env.payload.relayPayloadRef.parts;
        if (parts.length > 0 && parts.length <= RUNTIME_PARAMS.ipnsMaxPartsPerEnvelope) {
          const payloadRes = await resolveIpnsParts(parts, store);
          cacheHits += payloadRes.cacheHits;
          cacheMisses += payloadRes.cacheMisses;
          if (payloadRes.payload && payloadMatchesRef(payloadRes.payload, env.payload.relayPayloadRef!)) {
            partsResolved += parts.length;
            try {
              relayPayload = JSON.parse(textDecoder.decode(payloadRes.payload)) as Record<string, unknown>;
            } catch {
              relayPayload = null;
            }
          }
        }
      }

      chain.push({
        peerPrismId: headResult.peerPrismId,
        peerLabel: headResult.peerLabel,
        ipnsMailbox: headResult.ipnsMailbox,
        ok: true,
        durationMs: Math.round(performance.now() - start),
        envelope: env,
        relayPayload,
        partsResolved,
        cacheHits,
        cacheMisses,
      });

      opts.onProgress?.();
      cursor = env;
      if (opts.until?.(chain[chain.length - 1])) {
        end = 'found';
        break;
      }
    } catch {
      end = 'unreadable';
      break;
    }
  }

  // Return oldest-first so thread events ingest in chronological order
  return { chain: chain.reverse(), end };
}

