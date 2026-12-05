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
  RUNTIME_LIMITS,
  type IpnsRouterConfig,
} from './runtimeConfig';
import { verdantStore } from './verdantStore';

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
  payload?: {
    seq?: number;
    relayPayload?: Record<string, unknown>;
    relayPayloadRef?: {
      parts?: IpnsPartRef[];
      totalBytes?: number;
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
    st = { successes: 0, failures: 0, consecutiveFailures: 0, ewmaMs: 500 };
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

export function isPeerCircuitOpen(prismId: string, nowMs = Date.now()): boolean {
  const st = peerCircuits.get(prismId);
  if (!st) return false;
  return st.consecutiveFailures >= RUNTIME_LIMITS.circuitBreakerFailureThreshold && nowMs < st.nextEligibleAtMs;
}

export function recordPeerPollOutcome(
  prismId: string,
  ok: boolean,
  error?: string,
  nowMs = Date.now(),
): void {
  if (ok) {
    peerCircuits.delete(prismId);
    return;
  }
  const prev = peerCircuits.get(prismId) ?? {
    consecutiveFailures: 0,
    nextEligibleAtMs: 0,
    lastError: null,
  };
  const nextFailures = prev.consecutiveFailures + 1;
  let nextEligibleAtMs = 0;
  if (nextFailures >= RUNTIME_LIMITS.circuitBreakerFailureThreshold) {
    const exponent = Math.min(4, nextFailures - RUNTIME_LIMITS.circuitBreakerFailureThreshold);
    const backoff = Math.min(
      RUNTIME_LIMITS.circuitBreakerMaxBackoffMs,
      RUNTIME_LIMITS.circuitBreakerBaseBackoffMs * 2 ** exponent,
    );
    nextEligibleAtMs = nowMs + backoff;
  }
  peerCircuits.set(prismId, {
    consecutiveFailures: nextFailures,
    nextEligibleAtMs,
    lastError: error ?? 'poll failed',
  });
}

export function clearPeerCircuitsForTest(): void {
  peerCircuits.clear();
  routerHealth.clear();
}

export function getOpenCircuitCount(nowMs = Date.now()): number {
  let count = 0;
  for (const prismId of peerCircuits.keys()) {
    if (isPeerCircuitOpen(prismId, nowMs)) count += 1;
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

async function fetchIpnsRecordFromRouter(
  router: IpnsRouterConfig,
  encodedName: string,
  timeoutMs: number,
): Promise<Uint8Array> {
  const start = performance.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(router.buildGetUrl(encodedName), {
      method: 'GET',
      headers: { Accept: 'application/vnd.ipfs.ipns-record' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    recordRouterOutcome(router.id, true, performance.now() - start);
    return bytes;
  } catch (err) {
    recordRouterOutcome(router.id, false, performance.now() - start);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchIpnsRawRecord(
  ipnsName: string,
  isHead: boolean,
): Promise<{ bytes: Uint8Array | null; cacheHit: boolean }> {
  if (!isHead) {
    const cached = await verdantStore.getIpnsPart(ipnsName);
    if (cached && cached.byteLength > 0) {
      return { bytes: cached, cacheHit: true };
    }
    const existingFlight = inFlightParts.get(ipnsName);
    if (existingFlight) {
      return existingFlight;
    }
  }

  const encoded = encodeURIComponent(ipnsName);
  const routers = getOrderedRouters();
  const timeoutMs = RUNTIME_LIMITS.ipnsFetchTimeoutMs;

  if (!isHead) {
    const flight = (async () => {
      try {
        const record = await Promise.any(
          routers.map((r) => fetchIpnsRecordFromRouter(r, encoded, timeoutMs)),
        );
        await verdantStore.putIpnsPart(ipnsName, record);
        return { bytes: record, cacheHit: false };
      } catch {
        return { bytes: null, cacheHit: false };
      } finally {
        inFlightParts.delete(ipnsName);
      }
    })();
    inFlightParts.set(ipnsName, flight);
    return flight;
  }

  // For mutable mailbox heads, query routers in parallel and pick newest issuedAt
  const settled = await Promise.allSettled(
    routers.map((r) => fetchIpnsRecordFromRouter(r, encoded, timeoutMs)),
  );
  let bestRecord: Uint8Array | null = null;
  let bestIssuedAt = '';

  for (const r of settled) {
    if (r.status !== 'fulfilled' || !r.value) continue;
    const payloadBytes = decodeIpnsRecordPayload(r.value);
    if (!payloadBytes) continue;
    try {
      const env = JSON.parse(textDecoder.decode(payloadBytes)) as { issuedAt?: string };
      const issuedAt = typeof env.issuedAt === 'string' ? env.issuedAt : '';
      if (!bestRecord || issuedAt > bestIssuedAt) {
        bestRecord = r.value;
        bestIssuedAt = issuedAt;
      }
    } catch {
      if (!bestRecord) bestRecord = r.value;
    }
  }

  return { bytes: bestRecord, cacheHit: false };
}

export async function resolveIpnsParts(
  parts: IpnsPartRef[],
): Promise<{ payload: Uint8Array | null; cacheHits: number; cacheMisses: number }> {
  const chunks = new Array<Uint8Array>(parts.length);
  let cacheHits = 0;
  let cacheMisses = 0;

  const batchSize = RUNTIME_LIMITS.ipnsPartBatchSize;
  for (let i = 0; i < parts.length; i += batchSize) {
    const slice = parts.slice(i, i + batchSize);
    const resolved = await Promise.all(
      slice.map(async (part) => {
        const { bytes, cacheHit } = await fetchIpnsRawRecord(part.ipns, false);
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
  const res = await fetch(putRouter.buildPutUrl(encoded), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/vnd.ipfs.ipns-record' },
    body,
  });
  return { ok: res.ok, status: res.status };
}

export async function pollPeerMailboxDirect(peer: {
  prismId: string;
  label: string;
  ipnsMailbox: string;
}): Promise<PeerMailboxPollResult> {
  const start = performance.now();
  let cacheHits = 0;
  let cacheMisses = 0;

  try {
    const { bytes } = await fetchIpnsRawRecord(peer.ipnsMailbox, true);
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

    const envelope: DecodedVerdantEnvelope = {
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
      if (parts.length > 0 && parts.length <= RUNTIME_LIMITS.ipnsMaxPartsPerEnvelope) {
        const res = await resolveIpnsParts(parts);
        cacheHits += res.cacheHits;
        cacheMisses += res.cacheMisses;
        if (res.payload) {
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
  peers: Array<{ prismId: string; label: string; ipnsMailbox: string }>,
  concurrencyLimit = RUNTIME_LIMITS.maxConcurrentPeerPolls,
): Promise<PeerMailboxPollResult[]> {
  const results = new Array<PeerMailboxPollResult>(peers.length);
  const limit = Math.max(1, Math.min(concurrencyLimit, peers.length || 1));
  let cursor = 0;

  const worker = async () => {
    while (cursor < peers.length) {
      const idx = cursor;
      cursor += 1;
      const peer = peers[idx];

      if (isPeerCircuitOpen(peer.prismId)) {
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

      const res = await pollPeerMailboxDirect(peer);
      recordPeerPollOutcome(peer.prismId, res.ok, res.error);
      results[idx] = res;
    }
  };

  await Promise.all(Array.from({ length: limit }, () => worker()));
  return results;
}
