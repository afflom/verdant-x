/**
 * Extracted from afflom/verdantui @592353e `src/engine/verdantEnvelopeV2.ts` (Apache-2.0); only its two imports differ.
 * Carrier-Agnostic Verdant Envelope v2
 *
 * Clean-room standards-aligned envelope shared across ALL Verdant coordination tiers
 * (WebRTC `verdant-kernel-v1`, IPFS/IPNS Trustless Gateway mailbox, LAN, archival tiers):
 *   - Routing & Freshness without reading body: `destinationKeyId`, 16-byte `nonceHex`,
 *     `inReplyTo`, `issuedAt`, optional `expiresAt`.
 *   - Two Delivery Classes:
 *       * `ephemeral`: request/response traffic (VE-83 JSEP offer/answer, forge queries).
 *       * `persistent`: fan-out traffic (chat, proposals, approvals, pins, grants) backed by
 *         an outbound retry queue matched to signed `ack` envelopes via `inReplyTo`.
 *   - Typed Signed Refusals (never silent drops): `ERR_BAD_SCHEMA`, `ERR_UNKNOWN_KEY`,
 *     `ERR_BAD_SIGNATURE`, `ERR_NON_MEMBER`, `ERR_STALE_NONCE`, `ERR_EXPIRED`,
 *     `ERR_DIGEST_MISMATCH`.
 *   - Hybrid Post-Quantum Ready: carries `signatures.p256Hex` today and reserves
 *     `signatures.mlDsa65Hex` (NIST FIPS 204) for hybrid classical+PQ archival & identity
 *     durability. Private signing keys never leave local custody.
 */

import { blake3, jcs, keyOrderConflict } from '../vendor/studio/history-envelope.mjs';
export { keyOrderConflict };
/** The signing identity: a Prism ID with its P-256 key pair (the root identity record's key). */
export interface PrismInstanceIdentity {
  readonly prismId: string;
  readonly publicKeyJwk: JsonWebKey;
  readonly privateKeyJwk: JsonWebKey;
}

const teEnv = new TextEncoder();
function blake3JcsDigest(value: unknown): string {
  return `blake3:${blake3(teEnv.encode(jcs(value)))}`;
}

export const ENVELOPE_V2_SCHEMA = 'verdant/envelope/2' as const;

export type EnvelopeDeliveryClass = 'ephemeral' | 'persistent';

export type EnvelopePayloadKind =
  | 'mls-ciphertext'
  | 'thread-event'
  | 'jsep-offer'
  | 'jsep-answer'
  | 'catalog-pin'
  | 'ack'
  | 'reject';

export type EnvelopeRejectCode =
  | 'ERR_BAD_SCHEMA'
  | 'ERR_UNKNOWN_KEY'
  | 'ERR_BAD_SIGNATURE'
  | 'ERR_NON_MEMBER'
  | 'ERR_STALE_NONCE'
  | 'ERR_EXPIRED'
  | 'ERR_DIGEST_MISMATCH'
  | 'ERR_KEY_ORDER';

export interface EnvelopeV2Signatures {
  readonly p256Hex: string;
  /** Optional NIST FIPS 204 ML-DSA-65 post-quantum signature for hybrid archival/identity protection. */
  readonly mlDsa65Hex?: string;
}

export interface VerdantEnvelopeV2 {
  readonly schema: typeof ENVELOPE_V2_SCHEMA;
  readonly id: string;
  readonly deliveryClass: EnvelopeDeliveryClass;
  readonly payloadKind: EnvelopePayloadKind;
  readonly senderPrismId: string;
  /** Recipient Prism ID, MLS group ID, or thread target — enables carrier routing without reading body. */
  readonly destinationKeyId: string;
  /** 16-byte (32-hex) cryptographic replay nonce. */
  readonly nonceHex: string;
  /** Original envelope ID for replies, JSEP answers, ACKs, and signed rejects. */
  readonly inReplyTo?: string;
  readonly issuedAt: string;
  readonly expiresAt?: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly digest: string;
  readonly signatures: EnvelopeV2Signatures;
  readonly publicKeyJwk: JsonWebKey;
}

export interface EnvelopeVerificationContext {
  /** Optional allowlist of authorized member Prism IDs for this destination. */
  readonly allowedMembers?: ReadonlySet<string>;
  /** Optional pinned P-256 key thumbprints (`x.y`) per sender Prism ID; unknown keys refused if `requireKnownKey` is true. */
  readonly knownKeyThumbprints?: ReadonlyMap<string, string>;
  readonly requireKnownKey?: boolean;
  /** Replay tracker storing seen `${senderPrismId}:${nonceHex}` keys. */
  readonly seenNonces?: Set<string>;
  /** Max allowed clock skew / age for envelopes without explicit `expiresAt` (default 15 minutes for ephemeral). */
  readonly maxEphemeralAgeMs?: number;
  readonly nowMs?: number;
}

export type EnvelopeVerifyResult =
  | { readonly ok: true; readonly envelope: VerdantEnvelopeV2; readonly keyThumbprint: string }
  | { readonly ok: false; readonly code: EnvelopeRejectCode; readonly reason: string };

const HEX32_RE = /^[0-9a-f]{32}$/;
const VALID_DELIVERY_CLASSES: ReadonlySet<string> = new Set(['ephemeral', 'persistent']);
const VALID_PAYLOAD_KINDS: ReadonlySet<string> = new Set([
  'mls-ciphertext',
  'thread-event',
  'jsep-offer',
  'jsep-answer',
  'catalog-pin',
  'ack',
  'reject',
]);

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(clean) || clean.length % 2 !== 0) {
    throw new Error('invalid hex');
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function envelopeKeyThumbprint(jwk: JsonWebKey | undefined): string {
  if (!jwk?.x || !jwk?.y) return '';
  return `${jwk.x}.${jwk.y}`;
}

export function generateReplayNonceHex(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

/**
 * Signs and seals a Verdant Envelope v2 using the local custody P-256 identity key.
 */
export async function createSignedEnvelopeV2(
  identity: PrismInstanceIdentity,
  params: {
    readonly deliveryClass: EnvelopeDeliveryClass;
    readonly payloadKind: EnvelopePayloadKind;
    readonly destinationKeyId: string;
    readonly payload: Readonly<Record<string, unknown>>;
    readonly inReplyTo?: string;
    readonly ttlMs?: number;
    readonly nonceHex?: string;
    readonly mlDsa65Hex?: string;
  },
): Promise<VerdantEnvelopeV2> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error('refused: SubtleCrypto unavailable for envelope signing');
  }
  const dest = params.destinationKeyId.trim();
  if (!dest) {
    throw new Error('refused: destinationKeyId is required');
  }
  const nonceHex = (params.nonceHex ?? generateReplayNonceHex()).toLowerCase();
  if (!HEX32_RE.test(nonceHex)) {
    throw new Error('refused: nonceHex must be 16 bytes (32 lowercase hex chars)');
  }
  const now = Date.now();
  const issuedAt = new Date(now).toISOString();
  const expiresAt =
    typeof params.ttlMs === 'number' && params.ttlMs > 0
      ? new Date(now + params.ttlMs).toISOString()
      : undefined;

  const unsigned = {
    schema: ENVELOPE_V2_SCHEMA,
    deliveryClass: params.deliveryClass,
    payloadKind: params.payloadKind,
    senderPrismId: identity.prismId,
    destinationKeyId: dest,
    nonceHex,
    ...(params.inReplyTo?.trim() ? { inReplyTo: params.inReplyTo.trim() } : {}),
    issuedAt,
    ...(expiresAt ? { expiresAt } : {}),
    payload: params.payload,
  };
  const digest = blake3JcsDigest(unsigned);
  const id = `env-${digest.slice(7, 19)}`;
  const privateKey = await subtle.importKey(
    'jwk',
    identity.privateKeyJwk as JsonWebKey,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(
    await subtle.sign(
      { name: 'ECDSA', hash: 'SHA-256' },
      privateKey,
      new TextEncoder().encode(digest),
    ),
  );
  return {
    ...unsigned,
    id,
    digest,
    signatures: {
      p256Hex: bytesToHex(sig),
      ...(params.mlDsa65Hex ? { mlDsa65Hex: params.mlDsa65Hex } : {}),
    },
    publicKeyJwk: identity.publicKeyJwk,
  };
}

/**
 * Verifies a Verdant Envelope v2 and returns a typed refusal code on ANY failure (never silent drops).
 */
export async function verifyEnvelopeV2(
  raw: unknown,
  ctx: EnvelopeVerificationContext = {},
): Promise<EnvelopeVerifyResult> {
  if (!raw || typeof raw !== 'object') {
    return { ok: false, code: 'ERR_BAD_SCHEMA', reason: 'envelope must be an object' };
  }
  const obj = raw as Record<string, unknown>;
  if (
    obj.schema !== ENVELOPE_V2_SCHEMA ||
    typeof obj.id !== 'string' ||
    !VALID_DELIVERY_CLASSES.has(String(obj.deliveryClass ?? '')) ||
    !VALID_PAYLOAD_KINDS.has(String(obj.payloadKind ?? '')) ||
    typeof obj.senderPrismId !== 'string' ||
    !obj.senderPrismId.startsWith('prism:') ||
    typeof obj.destinationKeyId !== 'string' ||
    !obj.destinationKeyId.trim() ||
    typeof obj.nonceHex !== 'string' ||
    !HEX32_RE.test(obj.nonceHex) ||
    typeof obj.issuedAt !== 'string' ||
    !obj.payload ||
    typeof obj.payload !== 'object' ||
    typeof obj.digest !== 'string' ||
    !obj.signatures ||
    typeof obj.signatures !== 'object' ||
    !obj.publicKeyJwk ||
    typeof obj.publicKeyJwk !== 'object'
  ) {
    return { ok: false, code: 'ERR_BAD_SCHEMA', reason: 'missing or invalid envelope v2 fields' };
  }

  const env = raw as VerdantEnvelopeV2;
  const now = ctx.nowMs ?? Date.now();

  // 1. Freshness & expiry check
  if (env.expiresAt) {
    const expMs = Date.parse(env.expiresAt);
    if (!Number.isFinite(expMs) || expMs < now) {
      return { ok: false, code: 'ERR_EXPIRED', reason: `envelope expired at ${env.expiresAt}` };
    }
  } else if (env.deliveryClass === 'ephemeral') {
    const issuedMs = Date.parse(env.issuedAt);
    const maxAge = ctx.maxEphemeralAgeMs ?? 15 * 60_000;
    if (!Number.isFinite(issuedMs) || now - issuedMs > maxAge) {
      return { ok: false, code: 'ERR_EXPIRED', reason: 'ephemeral envelope exceeded max age' };
    }
  }

  // 2. Membership check (before expensive crypto if unauthorized)
  if (ctx.allowedMembers && !ctx.allowedMembers.has(env.senderPrismId)) {
    return {
      ok: false,
      code: 'ERR_NON_MEMBER',
      reason: `sender ${env.senderPrismId} is not an authorized member`,
    };
  }

  // 3. Key pinning / unknown key check
  const thumb = envelopeKeyThumbprint(env.publicKeyJwk);
  if (!thumb) {
    return { ok: false, code: 'ERR_UNKNOWN_KEY', reason: 'envelope missing P-256 public key coordinates' };
  }
  if (ctx.knownKeyThumbprints) {
    const pinned = ctx.knownKeyThumbprints.get(env.senderPrismId);
    if (pinned && pinned !== thumb) {
      return {
        ok: false,
        code: 'ERR_UNKNOWN_KEY',
        reason: `public key mismatch for ${env.senderPrismId}`,
      };
    }
    if (!pinned && ctx.requireKnownKey) {
      return {
        ok: false,
        code: 'ERR_UNKNOWN_KEY',
        reason: `unknown signing key for ${env.senderPrismId}`,
      };
    }
  }

  // 4. Replay nonce freshness check
  const replayKey = `${env.senderPrismId}:${env.nonceHex}`;
  if (ctx.seenNonces?.has(replayKey)) {
    return { ok: false, code: 'ERR_STALE_NONCE', reason: `replayed nonce ${env.nonceHex}` };
  }

  // 5. Canonical BLAKE3 digest & deterministic ID check
  const unsigned = {
    schema: ENVELOPE_V2_SCHEMA,
    deliveryClass: env.deliveryClass,
    payloadKind: env.payloadKind,
    senderPrismId: env.senderPrismId,
    destinationKeyId: env.destinationKeyId,
    nonceHex: env.nonceHex,
    ...(env.inReplyTo !== undefined ? { inReplyTo: env.inReplyTo } : {}),
    issuedAt: env.issuedAt,
    ...(env.expiresAt !== undefined ? { expiresAt: env.expiresAt } : {}),
    payload: env.payload,
  };
  const conflict = keyOrderConflict(unsigned);
  if (conflict) {
    return {
      ok: false,
      code: 'ERR_KEY_ORDER',
      reason: `locale-ambiguous JSON key pair (${conflict[0]}, ${conflict[1]}) refused before hashing`,
    };
  }
  const expectedDigest = blake3JcsDigest(unsigned);
  const expectedId = `env-${expectedDigest.slice(7, 19)}`;
  if (env.digest !== expectedDigest || env.id !== expectedId) {
    return { ok: false, code: 'ERR_DIGEST_MISMATCH', reason: 'canonical BLAKE3 digest mismatch' };
  }

  // 6. ECDSA P-256 signature verification
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    return { ok: false, code: 'ERR_BAD_SIGNATURE', reason: 'SubtleCrypto unavailable' };
  }
  try {
    const key = await subtle.importKey(
      'jwk',
      { kty: 'EC', crv: 'P-256', x: env.publicKeyJwk.x, y: env.publicKeyJwk.y, ext: true },
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
    const sigBytes = hexToBytes(env.signatures.p256Hex);
    const sigBuf = sigBytes.buffer.slice(sigBytes.byteOffset, sigBytes.byteOffset + sigBytes.byteLength) as ArrayBuffer;
    const valid = await subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      sigBuf,
      new TextEncoder().encode(env.digest),
    );
    if (!valid) {
      return { ok: false, code: 'ERR_BAD_SIGNATURE', reason: 'ECDSA P-256 signature verification failed' };
    }
  } catch {
    return { ok: false, code: 'ERR_BAD_SIGNATURE', reason: 'malformed ECDSA P-256 signature' };
  }

  ctx.seenNonces?.add(replayKey);
  return { ok: true, envelope: env, keyThumbprint: thumb };
}

/**
 * Emits a signed ephemeral `reject` envelope referencing the rejected envelope's ID.
 */
export async function createSignedRejectEnvelope(
  identity: PrismInstanceIdentity,
  params: {
    readonly destinationKeyId: string;
    readonly rejectedEnvelopeId: string;
    readonly code: EnvelopeRejectCode;
    readonly reason: string;
  },
): Promise<VerdantEnvelopeV2> {
  return createSignedEnvelopeV2(identity, {
    deliveryClass: 'ephemeral',
    payloadKind: 'reject',
    destinationKeyId: params.destinationKeyId,
    inReplyTo: params.rejectedEnvelopeId,
    ttlMs: 5 * 60_000,
    payload: {
      code: params.code,
      reason: params.reason,
    },
  });
}

/**
 * Emits a signed ephemeral `ack` envelope matching an incoming `persistent` envelope ID.
 */
export async function createSignedAckEnvelope(
  identity: PrismInstanceIdentity,
  original: VerdantEnvelopeV2,
): Promise<VerdantEnvelopeV2> {
  return createSignedEnvelopeV2(identity, {
    deliveryClass: 'ephemeral',
    payloadKind: 'ack',
    destinationKeyId: original.senderPrismId,
    inReplyTo: original.id,
    ttlMs: 5 * 60_000,
    payload: {
      ackedId: original.id,
      ackedDigest: original.digest,
    },
  });
}

export interface QueuedOutboundEntry {
  readonly envelope: VerdantEnvelopeV2;
  readonly enqueuedAtMs: number;
  readonly attempts: number;
  readonly lastAttemptMs: number | null;
  readonly ackedBy: readonly string[];
}

/**
 * Carrier-agnostic outbound queue for `persistent` envelopes.
 * Tracks per-recipient ACKs matched by `inReplyTo` so sleeping phones & async peers catch up cleanly.
 */
export class PersistentEnvelopeQueue {
  private readonly entries = new Map<string, QueuedOutboundEntry>();

  enqueue(envelope: VerdantEnvelopeV2, nowMs = Date.now()): void {
    if (envelope.deliveryClass !== 'persistent') {
      throw new Error('refused: only persistent deliveryClass envelopes enter PersistentEnvelopeQueue');
    }
    if (!this.entries.has(envelope.id)) {
      this.entries.set(envelope.id, {
        envelope,
        enqueuedAtMs: nowMs,
        attempts: 0,
        lastAttemptMs: null,
        ackedBy: [],
      });
    }
  }

  recordAttempt(envelopeId: string, nowMs = Date.now()): void {
    const cur = this.entries.get(envelopeId);
    if (!cur) return;
    this.entries.set(envelopeId, {
      ...cur,
      attempts: cur.attempts + 1,
      lastAttemptMs: nowMs,
    });
  }

  /**
   * Matches a verified `ack` envelope back to its queued original via `inReplyTo`.
   * Removes the entry once `requiredAcks` distinct recipients have acknowledged it (default 1).
   */
  ingestAck(ackEnvelope: VerdantEnvelopeV2, requiredAcks = 1): boolean {
    if (ackEnvelope.payloadKind !== 'ack' || !ackEnvelope.inReplyTo) return false;
    const cur = this.entries.get(ackEnvelope.inReplyTo);
    if (!cur) return false;
    const acked = cur.ackedBy.includes(ackEnvelope.senderPrismId)
      ? cur.ackedBy
      : [...cur.ackedBy, ackEnvelope.senderPrismId];
    if (acked.length >= requiredAcks) {
      this.entries.delete(ackEnvelope.inReplyTo);
    } else {
      this.entries.set(ackEnvelope.inReplyTo, { ...cur, ackedBy: acked });
    }
    return true;
  }

  listPending(): readonly QueuedOutboundEntry[] {
    return Array.from(this.entries.values());
  }

  size(): number {
    return this.entries.size;
  }
}
