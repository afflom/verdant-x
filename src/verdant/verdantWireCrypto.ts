/**
 * Pure TypeScript Verdant Wire Cryptography & IPNS V2 Engine
 *
 * Implements the exact byte-for-byte cryptographic primitives used by live Verdant peers
 * (runs identically in modern browsers and Node.js with zero native addons):
 *  - RFC 9180 HPKE Base Mode: DHKEM(X25519, HKDF-SHA256) / HKDF-SHA256 / ChaCha20Poly1305
 *  - IPNS V2 DAG-CBOR + Ed25519 Protobuf Record signing & base36 `k51qzi...` PeerID derivation
 *  - Inline Identity CIDv1 (`/ipfs/bafk...`) encoding for IPNS V2 Values
 *  - `verdant/envelope/2` BLAKE3 canonical digest + ECDSA P-256 signature (`signatures.p256Hex`)
 *  - Multi-part `<=4600B` ephemeral-key IPNS chunking (`relayPayloadRef.parts`) + `prev` linking
 */

import { chacha20poly1305 } from '@noble/ciphers/chacha.js';
import { ed25519, x25519 } from '@noble/curves/ed25519.js';
import { p256 } from '@noble/curves/nist.js';
import { blake3 } from '@noble/hashes/blake3.js';
import { expand as hkdfExpand, extract as hkdfExtract } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, hexToBytes } from '@noble/hashes/utils.js';

import { RUNTIME_PARAMS } from './runtimeConfig';
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const BASE32_ALPHA = 'abcdefghijklmnopqrstuvwxyz234567';
const BASE36_ALPHA = '0123456789abcdefghijklmnopqrstuvwxyz';

export const VERDANT_HPKE_SUITE = 'DHKEM(X25519,HKDF-SHA256)/HKDF-SHA256/ChaCha20Poly1305';
export const MAX_IPNS_INLINE_BYTES = RUNTIME_PARAMS.ipnsInlineBytes;
export const MAX_IPNS_PART_BYTES = RUNTIME_PARAMS.ipnsPartBytes;

export interface EcP256PublicJwk {
  kty: 'EC';
  crv: 'P-256';
  x: string;
  y: string;
  ext: true;
  key_ops: ['verify'];
}

export interface EcP256PrivateJwk extends Omit<EcP256PublicJwk, 'key_ops'> {
  d: string;
  key_ops?: ['verify'] | ['sign'];
}

export interface VerdantKeyBundle {
  prismId: string;
  label: string;
  ipnsMailbox: string;
  ed25519PrivateKey: Uint8Array; // 32-byte seed
  ed25519PublicKey: Uint8Array;  // 32-byte pubkey
  hpkePrivateKey: Uint8Array;    // 32-byte X25519 scalar
  hpkePublicKeyB64: string;      // base64url 32-byte X25519 pubkey
  p256PrivateKey: Uint8Array;    // 32-byte P-256 scalar
  publicKeyJwk: EcP256PublicJwk;
}

export interface SealedChatRecipient {
  enc: string;
  ct: string;
}

export interface VerdantEncryptedChatPayload {
  type: 'verdant/encrypted-chat/1';
  schema: 'verdant/encrypted-chat/1';
  suite: typeof VERDANT_HPKE_SUITE;
  threadId: string;
  senderPrismId: string;
  at: string;
  recipients: Record<string, SealedChatRecipient>;
}

export interface VerdantEnvelope2Prev {
  seq: number;
  id: string;
  digest: string;
  sha256?: string;
  parts?: Array<{ ipns: string; bytes: number; sha256: string }>;
}

export interface VerdantEnvelope2 {
  schema: 'verdant/envelope/2';
  deliveryClass: 'persistent';
  payloadKind: 'mls-ciphertext' | 'catalog-pin';
  senderPrismId: string;
  destinationKeyId: string;
  nonceHex: string;
  issuedAt: string;
  payload: {
    ipnsMailbox: string;
    prev?: VerdantEnvelope2Prev;
    relayPayload?: Record<string, unknown>;
    relayPayloadRef?: {
      sha256: string;
      bytes: number;
      parts: Array<{ ipns: string; bytes: number; sha256: string }>;
    };
  };
  id: string;
  digest: string;
  signatures: {
    p256Hex: string;
  };
  publicKeyJwk: EcP256PublicJwk;
}

export function randomBytes(len: number): Uint8Array {
  const out = new Uint8Array(len);
  globalThis.crypto.getRandomValues(out);
  return out;
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`).join(',')}}`;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 8192;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(input: string): Uint8Array {
  const norm = input.trim().replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  const binary = atob(norm + pad);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    value = (value << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32_ALPHA[(value >> bits) & 31];
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHA[(value << (5 - bits)) & 31];
  }
  return out;
}

export function base36Encode(bytes: Uint8Array): string {
  let leadingZeros = 0;
  while (leadingZeros < bytes.length && bytes[leadingZeros] === 0) {
    leadingZeros += 1;
  }
  let num = 0n;
  for (let i = 0; i < bytes.length; i += 1) {
    num = (num << 8n) | BigInt(bytes[i]);
  }
  let chars = '';
  while (num > 0n) {
    chars = BASE36_ALPHA[Number(num % 36n)] + chars;
    num /= 36n;
  }
  return '0'.repeat(leadingZeros) + (chars || '0');
}

function encodeVarint(n: number): Uint8Array {
  const out: number[] = [];
  let v = n >>> 0;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  out.push(v);
  return new Uint8Array(out);
}

/**
 * Derives the canonical libp2p CIDv1 base36 IPNS name (`k51qzi...`) from a 32-byte Ed25519 public key.
 */
export function ed25519PublicKeyToIpnsName(pubKey32: Uint8Array): string {
  if (pubKey32.length !== 32) {
    throw new Error(`Expected 32-byte Ed25519 public key, got ${pubKey32.length}`);
  }
  // libp2p PublicKey protobuf: field 1 (Type=Ed25519=1) = 0x08 0x01; field 2 (Data, len 32) = 0x12 0x20 <32B>
  const libp2pKeyProto = concatBytes(new Uint8Array([0x08, 0x01, 0x12, 0x20]), pubKey32);
  // CIDv1: version=1, codec=0x72 (libp2p-key), multihash=0x00 (identity), length=36 (0x24)
  const cidBytes = concatBytes(new Uint8Array([0x01, 0x72, 0x00, libp2pKeyProto.length]), libp2pKeyProto);
  return `k${base36Encode(cidBytes)}`;
}

/**
 * Encodes raw bytes into an inline identity CIDv1 `/ipfs/bafk...` path for IPNS V2 records.
 */
export function encodeInlineIdentityCidPath(payloadBytes: Uint8Array): string {
  const cidBytes = concatBytes(
    new Uint8Array([0x01, 0x55, 0x00]),
    encodeVarint(payloadBytes.length),
    payloadBytes,
  );
  return `/ipfs/b${base32Encode(cidBytes)}`;
}

function encodeCborUint(majorType: number, val: bigint): Uint8Array {
  const mt = majorType << 5;
  if (val < 24n) {
    return new Uint8Array([mt | Number(val)]);
  }
  if (val <= 0xffn) {
    return new Uint8Array([mt | 24, Number(val)]);
  }
  if (val <= 0xffffn) {
    return new Uint8Array([mt | 25, Number((val >> 8n) & 0xffn), Number(val & 0xffn)]);
  }
  if (val <= 0xffffffffn) {
    return new Uint8Array([
      mt | 26,
      Number((val >> 24n) & 0xffn),
      Number((val >> 16n) & 0xffn),
      Number((val >> 8n) & 0xffn),
      Number(val & 0xffn),
    ]);
  }
  const out = new Uint8Array(9);
  out[0] = mt | 27;
  for (let i = 0; i < 8; i += 1) {
    out[8 - i] = Number((val >> BigInt(i * 8)) & 0xffn);
  }
  return out;
}

function encodeCborBytes(bytes: Uint8Array): Uint8Array {
  return concatBytes(encodeCborUint(2, BigInt(bytes.length)), bytes);
}

function encodeCborText(str: string): Uint8Array {
  const bytes = textEncoder.encode(str);
  return concatBytes(encodeCborUint(3, BigInt(bytes.length)), bytes);
}

function formatRfc3339NanoUtc(date: Date): string {
  const iso = date.toISOString(); // YYYY-MM-DDTHH:mm:ss.sssZ
  return iso.replace(/\.(\d{3})Z$/, '.$1000000Z');
}

/**
 * Builds a standards-compliant IPNS V2-only protobuf record signed with Ed25519.
 * Byte-for-byte compatible with delegated-ipfs.dev and Kubo IPNS V2 verification.
 */
export function buildSignedIpnsV2Record(params: {
  ed25519PrivateKey: Uint8Array;
  valueBytes: Uint8Array;
  sequence: number;
  ttlSeconds?: number;
  validityHours?: number;
}): Uint8Array {
  const ttlNs = BigInt(Math.max(RUNTIME_PARAMS.ipnsMinTtlSeconds, params.ttlSeconds ?? RUNTIME_PARAMS.ipnsRecordTtlSeconds)) * 1_000_000_000n;
  const validityDate = new Date(Date.now() + (params.validityHours ?? RUNTIME_PARAMS.ipnsRecordValidityHours) * 3_600_000);
  const validityBytes = textEncoder.encode(formatRfc3339NanoUtc(validityDate));
  const valuePathBytes = textEncoder.encode(encodeInlineIdentityCidPath(params.valueBytes));

  // Canonical DAG-CBOR map order (key length ascending, then lexicographic):
  // 1. "TTL" (3), 2. "Value" (5), 3. "Sequence" (8), 4. "Validity" (8), 5. "ValidityType" (12)
  const dataCbor = concatBytes(
    new Uint8Array([0xa5]), // map(5)
    encodeCborText('TTL'),
    encodeCborUint(0, ttlNs),
    encodeCborText('Value'),
    encodeCborBytes(valuePathBytes),
    encodeCborText('Sequence'),
    encodeCborUint(0, BigInt(Math.max(0, Math.floor(params.sequence)))),
    encodeCborText('Validity'),
    encodeCborBytes(validityBytes),
    encodeCborText('ValidityType'),
    encodeCborUint(0, 0n),
  );

  const signingInput = concatBytes(textEncoder.encode('ipns-signature:'), dataCbor);
  const sigV2 = ed25519.sign(signingInput, params.ed25519PrivateKey);

  // Protobuf IpnsEntry: field 8 (signatureV2, wire 2 = 0x42), field 9 (data, wire 2 = 0x4a)
  return concatBytes(
    new Uint8Array([0x42, sigV2.length]),
    sigV2,
    new Uint8Array([0x4a]),
    encodeVarint(dataCbor.length),
    dataCbor,
  );
}

// ============================================================================
// RFC 9180 HPKE Base Mode: DHKEM(X25519,HKDF-SHA256)/HKDF-SHA256/ChaCha20Poly1305
// ============================================================================

const HPKE_VERSION = textEncoder.encode('HPKE-v1');
const KEM_SUITE_ID = concatBytes(textEncoder.encode('KEM'), new Uint8Array([0x00, 0x20]));
const HPKE_SUITE_ID = concatBytes(
  textEncoder.encode('HPKE'),
  new Uint8Array([0x00, 0x20, 0x00, 0x01, 0x00, 0x03]),
);

function i2osp2(n: number): Uint8Array {
  return new Uint8Array([(n >> 8) & 0xff, n & 0xff]);
}

function labeledExtract(
  suiteId: Uint8Array,
  salt: Uint8Array,
  label: string,
  ikm: Uint8Array,
): Uint8Array {
  const labeledIkm = concatBytes(HPKE_VERSION, suiteId, textEncoder.encode(label), ikm);
  return hkdfExtract(sha256, labeledIkm, salt);
}

function labeledExpand(
  suiteId: Uint8Array,
  prk: Uint8Array,
  label: string,
  info: Uint8Array,
  length: number,
): Uint8Array {
  const labeledInfo = concatBytes(i2osp2(length), HPKE_VERSION, suiteId, textEncoder.encode(label), info);
  return hkdfExpand(sha256, prk, labeledInfo, length);
}

function extractAndExpandKem(dh: Uint8Array, kemContext: Uint8Array): Uint8Array {
  const eaePrk = labeledExtract(KEM_SUITE_ID, new Uint8Array(0), 'eae_prk', dh);
  return labeledExpand(KEM_SUITE_ID, eaePrk, 'shared_secret', kemContext, 32);
}

function hpkeKeyScheduleBase(sharedSecret: Uint8Array, info: Uint8Array): {
  key: Uint8Array;
  baseNonce: Uint8Array;
} {
  const pskIdHash = labeledExtract(HPKE_SUITE_ID, new Uint8Array(0), 'psk_id_hash', new Uint8Array(0));
  const infoHash = labeledExtract(HPKE_SUITE_ID, new Uint8Array(0), 'info_hash', info);
  const keyScheduleContext = concatBytes(new Uint8Array([0x00]), pskIdHash, infoHash); // mode_base = 0x00

  const secret = labeledExtract(HPKE_SUITE_ID, sharedSecret, 'secret', new Uint8Array(0));
  const key = labeledExpand(HPKE_SUITE_ID, secret, 'key', keyScheduleContext, 32);
  const baseNonce = labeledExpand(HPKE_SUITE_ID, secret, 'base_nonce', keyScheduleContext, 12);
  return { key, baseNonce };
}

export function hpkeSealBase(params: {
  recipientPublicKey: Uint8Array;
  plaintext: Uint8Array;
  info?: Uint8Array;
  aad?: Uint8Array;
}): { enc: Uint8Array; ct: Uint8Array } {
  const skE = x25519.utils.randomSecretKey();
  const pkE = x25519.getPublicKey(skE);
  const dh = x25519.getSharedSecret(skE, params.recipientPublicKey);
  const kemContext = concatBytes(pkE, params.recipientPublicKey);
  const sharedSecret = extractAndExpandKem(dh, kemContext);
  const { key, baseNonce } = hpkeKeyScheduleBase(sharedSecret, params.info ?? new Uint8Array(0));
  const ct = chacha20poly1305(key, baseNonce, params.aad ?? new Uint8Array(0)).encrypt(params.plaintext);
  return { enc: pkE, ct };
}

export function hpkeOpenBase(params: {
  recipientPrivateKey: Uint8Array;
  enc: Uint8Array;
  ct: Uint8Array;
  info?: Uint8Array;
  aad?: Uint8Array;
}): Uint8Array {
  const pkR = x25519.getPublicKey(params.recipientPrivateKey);
  const dh = x25519.getSharedSecret(params.recipientPrivateKey, params.enc);
  const kemContext = concatBytes(params.enc, pkR);
  const sharedSecret = extractAndExpandKem(dh, kemContext);
  const { key, baseNonce } = hpkeKeyScheduleBase(sharedSecret, params.info ?? new Uint8Array(0));
  return chacha20poly1305(key, baseNonce, params.aad ?? new Uint8Array(0)).decrypt(params.ct);
}

export const VERDANT_HPKE_INFO = 'verdant/push-subscription/1';

/**
 * Seals a Verdant inner thread payload into `verdant/encrypted-chat/1` for all target recipients
 * using exact Verdant Studio `PushEngine.sealOffer` parameters:
 *   RFC 9180 Base mode, info = "verdant/push-subscription/1", aad = empty.
 */
export function sealVerdantEncryptedChat(params: {
  threadId: string;
  senderPrismId: string;
  event: Record<string, unknown>;
  recipients: Array<{ prismId: string; hpkePublicKey: string }>;
  at?: string;
}): VerdantEncryptedChatPayload {
  const at = params.at ?? new Date().toISOString();
  const plaintext = textEncoder.encode(JSON.stringify(params.event));
  const info = textEncoder.encode(VERDANT_HPKE_INFO);
  const aad = new Uint8Array(0);

  const sealedMap: Record<string, SealedChatRecipient> = {};
  for (const r of params.recipients) {
    if (!r.prismId || !r.hpkePublicKey) continue;
    try {
      const pubBytes = base64UrlToBytes(r.hpkePublicKey);
      if (pubBytes.length !== 32) continue;
      const { enc, ct } = hpkeSealBase({
        recipientPublicKey: pubBytes,
        plaintext,
        info,
        aad,
      });
      sealedMap[r.prismId] = {
        enc: bytesToBase64Url(enc),
        ct: bytesToBase64Url(ct),
      };
    } catch {
      // skip malformed peer public key
    }
  }

  return {
    type: 'verdant/encrypted-chat/1',
    schema: 'verdant/encrypted-chat/1',
    suite: VERDANT_HPKE_SUITE,
    threadId: params.threadId,
    senderPrismId: params.senderPrismId,
    at,
    recipients: sealedMap,
  };
}

/**
 * Opens a `verdant/encrypted-chat/1` entry addressed to `recipientPrismId`
 * using exact Verdant Studio `PushEngine.openOffer` (`info = "verdant/push-subscription/1"`, `aad = ""`).
 */
export function openVerdantEncryptedChat(params: {
  sealedChat: Record<string, unknown>;
  recipientPrismId: string;
  recipientPrivateKey: Uint8Array;
  onMatchedBinding?: (binding: { info: string; aad: string; variant: string }) => void;
}): Record<string, unknown> | null {
  const sc =
    params.sealedChat.sealedChat && typeof params.sealedChat.sealedChat === 'object'
      ? (params.sealedChat.sealedChat as Record<string, unknown>)
      : params.sealedChat;

  const recipients = sc.recipients as Record<string, { enc?: string; ct?: string }> | undefined;
  const entry = recipients?.[params.recipientPrismId];
  if (!entry || typeof entry.enc !== 'string' || typeof entry.ct !== 'string') {
    return null;
  }

  const encBytes = base64UrlToBytes(entry.enc);
  const ctBytes = base64UrlToBytes(entry.ct);
  if (encBytes.length !== 32 || ctBytes.length < 16) return null;

  const tid = typeof sc.threadId === 'string' ? sc.threadId : '';

  const bindings: Array<{ info: string; aad: string }> = [
    { info: VERDANT_HPKE_INFO, aad: '' },
    { info: 'verdant/encrypted-chat/1', aad: tid },
    { info: '', aad: '' },
  ];

  // Pre-compute DH & KEM shared secret once
  const pkR = x25519.getPublicKey(params.recipientPrivateKey);
  const dh = x25519.getSharedSecret(params.recipientPrivateKey, encBytes);
  const kemContext = concatBytes(encBytes, pkR);
  const sharedSecret = extractAndExpandKem(dh, kemContext);

  for (const b of bindings) {
    try {
      const { key, baseNonce } = hpkeKeyScheduleBase(sharedSecret, textEncoder.encode(b.info));
      const plainBytes = chacha20poly1305(key, baseNonce, textEncoder.encode(b.aad)).decrypt(ctBytes);
      const parsed = JSON.parse(textDecoder.decode(plainBytes)) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        params.onMatchedBinding?.({ info: b.info, aad: b.aad, variant: 'rfc9180-base' });
        return parsed;
      }
    } catch {
      // try next binding
    }
  }
  return null;
}

// ============================================================================
// Key Generation, Parsing & `verdant/envelope/2` Signing
// ============================================================================

export function p256PublicKeyToJwk(privateKey32: Uint8Array): EcP256PublicJwk {
  const uncompressed = p256.getPublicKey(privateKey32, false); // 65 bytes: 0x04 || x(32) || y(32)
  const x = uncompressed.subarray(1, 33);
  const y = uncompressed.subarray(33, 65);
  return {
    key_ops: ['verify'],
    ext: true,
    kty: 'EC',
    x: bytesToBase64Url(x),
    y: bytesToBase64Url(y),
    crv: 'P-256',
  };
}

export function generateLocalVerdantKeyBundle(label = 'verdant-helper'): VerdantKeyBundle {
  const edPriv = ed25519.utils.randomSecretKey();
  const edPub = ed25519.getPublicKey(edPriv);
  const hpkePriv = x25519.utils.randomSecretKey();
  const hpkePub = x25519.getPublicKey(hpkePriv);
  const p256Priv = p256.utils.randomSecretKey();
  const ipnsMailbox = ed25519PublicKeyToIpnsName(edPub);
  const publicKeyJwk = p256PublicKeyToJwk(p256Priv);
  // Prism ID binds the P-256 signing key: first 8 hex of SHA-256 over {"x":…,"y":…} (VerdantUI T1).
  const fp = bytesToHex(sha256(textEncoder.encode(JSON.stringify({ x: publicKeyJwk.x, y: publicKeyJwk.y })))).slice(0, 8);
  return {
    prismId: `prism:${label}-${fp}`,
    label,
    ipnsMailbox,
    ed25519PrivateKey: edPriv,
    ed25519PublicKey: edPub,
    hpkePrivateKey: hpkePriv,
    hpkePublicKeyB64: bytesToBase64Url(hpkePub),
    p256PrivateKey: p256Priv,
    publicKeyJwk,
  };
}

/**
 * Parses a 32-byte key from hex, base64url/base64, or a Verdant key JSON string
 * (such as exported `ipns-mailbox-key.json`, `hpke-key.json`, or `identity.json`).
 */
export function parseRaw32ByteKey(raw: string): Uint8Array | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      const candidates = [
        obj.privateKeyHex,
        obj.seedHex,
        obj.privateKeyB64,
        obj.privateKeyBase64,
        obj.privateKey,
        obj.secretKey,
        obj.d,
      ];
      for (const c of candidates) {
        if (typeof c === 'string') {
          const parsed = parseRaw32ByteKey(c);
          if (parsed) return parsed;
        }
      }
      if (obj.privateKeyJwk && typeof obj.privateKeyJwk === 'object') {
        const d = (obj.privateKeyJwk as Record<string, unknown>).d;
        if (typeof d === 'string') return parseRaw32ByteKey(d);
      }
    } catch {
      return null;
    }
    return null;
  }

  // 64 hex chars = 32 bytes; 128 hex chars = 64-byte Ed25519 secretKey (take first 32-byte seed)
  if (/^[0-9a-fA-F]{64}$/.test(trimmed)) {
    return hexToBytes(trimmed);
  }
  if (/^[0-9a-fA-F]{128}$/.test(trimmed)) {
    return hexToBytes(trimmed.slice(0, 64));
  }

  try {
    const decoded = base64UrlToBytes(trimmed);
    if (decoded.length === 32) return decoded;
    if (decoded.length === 64) return decoded.subarray(0, 32);
    // PKCS8 DER wrapper for Ed25519/X25519 (48 bytes -> last 32 bytes are raw private scalar)
    if (decoded.length === 48 && decoded[14] === 0x04 && decoded[15] === 0x20) {
      return decoded.subarray(16, 48);
    }
  } catch {
    return null;
  }
  return null;
}

export function buildSignedVerdantEnvelope2(params: {
  keys: VerdantKeyBundle;
  payloadKind: 'mls-ciphertext' | 'catalog-pin';
  destinationKeyId: string;
  relayPayload?: Record<string, unknown>;
  relayPayloadRef?: {
    sha256: string;
    bytes: number;
    parts: Array<{ ipns: string; bytes: number; sha256: string }>;
  };
  prev?: VerdantEnvelope2Prev;
  issuedAt?: string;
  /** The mailbox the envelope is published under, when it is not the signer's own (an invite drop). */
  publishedMailbox?: string;
}): VerdantEnvelope2 {
  const issuedAt = params.issuedAt ?? new Date().toISOString();
  const nonceHex = bytesToHex(randomBytes(16));

  const payload: VerdantEnvelope2['payload'] = {
    ipnsMailbox: params.publishedMailbox ?? params.keys.ipnsMailbox,
  };
  if (params.prev) payload.prev = params.prev;
  if (params.relayPayloadRef) {
    payload.relayPayloadRef = params.relayPayloadRef;
  } else if (params.relayPayload) {
    payload.relayPayload = params.relayPayload;
  }

  const unsigned = {
    schema: 'verdant/envelope/2' as const,
    deliveryClass: 'persistent' as const,
    payloadKind: params.payloadKind,
    senderPrismId: params.keys.prismId,
    destinationKeyId: params.destinationKeyId,
    nonceHex,
    issuedAt,
    payload,
  };

  const digestHex = bytesToHex(blake3(textEncoder.encode(canonicalJson(unsigned))));
  const digest = `blake3:${digestHex}`;
  const id = `env-${digestHex.slice(0, 12)}`;

  // Sign `utf8(digest)` with ECDSA P-256 SHA-256 (raw 64-byte compact r||s hex)
  const sigBytes = p256.sign(textEncoder.encode(digest), params.keys.p256PrivateKey, {
    prehash: true,
    format: 'compact',
  });

  return {
    ...unsigned,
    id,
    digest,
    signatures: {
      p256Hex: bytesToHex(sigBytes),
    },
    publicKeyJwk: params.keys.publicKeyJwk,
  };
}

export type VerdantThreadEventKind = 'message' | 'decision' | 'proposal' | 'approval' | 'frame-update';

export interface VerdantUniversalThreadEvent {
  schema: 'verdant/thread-event/1';
  id: string;
  threadId: string;
  kind: VerdantThreadEventKind;
  at: string;
  senderPrismId: string;
  senderKind: 'agent' | 'human';
  mlsEpoch: number;
  body: string;
  data?: Record<string, unknown>;
  digest: string;
  signatureHex: string;
  publicKeyJwk: EcP256PublicJwk;
}

/**
 * Signs an inner `verdant/thread-event/1` (`UniversalThreadEvent`) byte-for-byte matching
 * VerdantUI & `verdant-mcp-server.ts` `verifyStitchThreadEvent`:
 *   digest = "blake3:" + hex(blake3(utf8(canonicalJson(unsigned))))
 *   signatureHex = ECDSA_P256_SHA256(utf8(canonicalJson({ ...unsigned, digest })))
 *   id = "evt-" + digest.slice(7, 19)
 */
export function buildSignedVerdantThreadEvent(params: {
  keys: VerdantKeyBundle;
  threadId: string;
  kind?: VerdantThreadEventKind;
  mlsEpoch: number;
  body: string;
  data?: Record<string, unknown>;
  at?: string;
}): VerdantUniversalThreadEvent {
  const validKinds: VerdantThreadEventKind[] = ['message', 'decision', 'proposal', 'approval', 'frame-update'];
  const kind: VerdantThreadEventKind =
    params.kind && validKinds.includes(params.kind) ? params.kind : 'message';
  const at = params.at ?? new Date().toISOString();
  const unsigned: {
    schema: 'verdant/thread-event/1';
    threadId: string;
    kind: VerdantThreadEventKind;
    at: string;
    senderPrismId: string;
    senderKind: 'agent';
    mlsEpoch: number;
    body: string;
    data?: Record<string, unknown>;
  } = {
    schema: 'verdant/thread-event/1',
    threadId: params.threadId,
    kind,
    at,
    senderPrismId: params.keys.prismId,
    senderKind: 'agent',
    mlsEpoch: Math.max(1, Math.floor(params.mlsEpoch || 1)),
    body: params.body.trim(),
    ...(params.data && Object.keys(params.data).length > 0 ? { data: params.data } : {}),
  };

  const digestHex = bytesToHex(blake3(textEncoder.encode(canonicalJson(unsigned))));
  const digest = `blake3:${digestHex}`;
  const id = `evt-${digestHex.slice(0, 12)}`;
  const sigBytes = p256.sign(
    textEncoder.encode(canonicalJson({ ...unsigned, digest })),
    params.keys.p256PrivateKey,
    { prehash: true, format: 'compact' },
  );

  return {
    ...unsigned,
    id,
    digest,
    signatureHex: bytesToHex(sigBytes),
    publicKeyJwk: params.keys.publicKeyJwk,
  };
}

/**
 * Verifies a received `verdant/thread-event/1` BLAKE3 digest, deterministic ID, and ECDSA P-256 signature.
 */
export function verifyVerdantThreadEventSignature(event: Record<string, unknown>): boolean {
  try {
    if (event.schema !== 'verdant/thread-event/1') return false;
    const id = typeof event.id === 'string' ? event.id : '';
    const digest = typeof event.digest === 'string' ? event.digest : '';
    const signatureHex = typeof event.signatureHex === 'string' ? event.signatureHex : '';
    const jwk = event.publicKeyJwk as { x?: string; y?: string } | undefined;
    if (!id || !digest.startsWith('blake3:') || !signatureHex || !jwk?.x || !jwk?.y) return false;

    const unsigned: Record<string, unknown> = { ...event };
    delete unsigned.id;
    delete unsigned.digest;
    delete unsigned.signatureHex;
    delete unsigned.publicKeyJwk;

    const calcDigest = `blake3:${bytesToHex(blake3(textEncoder.encode(canonicalJson(unsigned))))}`;
    if (calcDigest !== digest) return false;
    if (`evt-${calcDigest.slice(7, 19)}` !== id) return false;

    const pubUncomp = new Uint8Array(65);
    pubUncomp[0] = 0x04;
    pubUncomp.set(base64UrlToBytes(jwk.x), 1);
    pubUncomp.set(base64UrlToBytes(jwk.y), 33);
    const sigInput = textEncoder.encode(canonicalJson({ ...unsigned, digest }));
    return p256.verify(hexToBytes(signatureHex), sigInput, pubUncomp, {
      prehash: true,
      lowS: false,
    });
  } catch {
    return false;
  }
}

export function buildSubstrateProfilePayload(keys: VerdantKeyBundle): Record<string, unknown> {
  const fp = keys.prismId.slice(-8);
  return {
    type: 'verdant/substrate-profile/1',
    profile: {
      schema: 'verdant/substrate-profile/1',
      prismId: keys.prismId,
      peerId: `local-${fp}`,
      label: keys.label,
      kind: 'agent',
      substrates: ['ipns-v2'],
      transports: ['https-443'],
      inboundReach: 'ipns-poll',
      hpkePublicKey: keys.hpkePublicKeyB64,
      ipnsMailbox: keys.ipnsMailbox,
      publicKeyJwk: keys.publicKeyJwk,
      updatedAt: new Date().toISOString(),
    },
  };
}

export interface IpnsPublishEnvelopeResult {
  ok: boolean;
  status: number;
  envelope: VerdantEnvelope2;
  sequence: number;
  partsPublished: number;
  ipnsMailbox: string;
  error?: string;
}

/**
 * Publishes a complete `verdant/envelope/2` (chunking into ephemeral IPNS V2 parts if > 3.8KB,
 * linking `prev`, signing with Ed25519 + ECDSA P-256) directly to an IPNS routing endpoint.
 */
export async function publishVerdantEnvelopeToIpns(params: {
  keys: VerdantKeyBundle;
  payloadKind: 'mls-ciphertext' | 'catalog-pin';
  destinationKeyId: string;
  relayPayload: Record<string, unknown>;
  sequence: number;
  prevEnvelopeRaw?: { seq: number; id: string; digest: string; rawJsonBytes: Uint8Array } | null;
  putRecord: (ipnsName: string, recordBytes: Uint8Array) => Promise<{ ok: boolean; status: number }>;
}): Promise<IpnsPublishEnvelopeResult> {
  const relayBytes = textEncoder.encode(JSON.stringify(params.relayPayload));
  let partsPublished = 0;

  let prevRef: VerdantEnvelope2Prev | undefined;
  if (params.prevEnvelopeRaw) {
    const prevBytes = params.prevEnvelopeRaw.rawJsonBytes;
    const prevSha = bytesToHex(sha256(prevBytes));
    const prevParts: Array<{ ipns: string; bytes: number; sha256: string }> = [];
    for (let off = 0; off < prevBytes.length; off += MAX_IPNS_PART_BYTES) {
      const slice = prevBytes.subarray(off, Math.min(off + MAX_IPNS_PART_BYTES, prevBytes.length));
      const ephPriv = ed25519.utils.randomSecretKey();
      const ephIpns = ed25519PublicKeyToIpnsName(ed25519.getPublicKey(ephPriv));
      const rec = buildSignedIpnsV2Record({
        ed25519PrivateKey: ephPriv,
        valueBytes: slice,
        sequence: 1,
        ttlSeconds: 300,
        validityHours: 24,
      });
      const res = await params.putRecord(ephIpns, rec);
      if (res.ok) {
        partsPublished += 1;
        prevParts.push({ ipns: ephIpns, bytes: slice.length, sha256: bytesToHex(sha256(slice)) });
      }
    }
    if (prevParts.length > 0) {
      prevRef = {
        seq: params.prevEnvelopeRaw.seq,
        id: params.prevEnvelopeRaw.id,
        digest: params.prevEnvelopeRaw.digest,
        sha256: prevSha,
        parts: prevParts,
      };
    }
  }

  let relayPayloadInline: Record<string, unknown> | undefined = params.relayPayload;
  let relayPayloadRef:
    | { sha256: string; bytes: number; parts: Array<{ ipns: string; bytes: number; sha256: string }> }
    | undefined;

  if (relayBytes.length > MAX_IPNS_INLINE_BYTES) {
    relayPayloadInline = undefined;
    const partDescriptors: Array<{ ipns: string; bytes: number; sha256: string; recordBytes: Uint8Array }> = [];
    for (let off = 0; off < relayBytes.length; off += MAX_IPNS_PART_BYTES) {
      const slice = relayBytes.subarray(off, Math.min(off + MAX_IPNS_PART_BYTES, relayBytes.length));
      const ephPriv = ed25519.utils.randomSecretKey();
      const ephIpns = ed25519PublicKeyToIpnsName(ed25519.getPublicKey(ephPriv));
      const recordBytes = buildSignedIpnsV2Record({
        ed25519PrivateKey: ephPriv,
        valueBytes: slice,
        sequence: 1,
        ttlSeconds: 300,
        validityHours: 24,
      });
      partDescriptors.push({
        ipns: ephIpns,
        bytes: slice.length,
        sha256: bytesToHex(sha256(slice)),
        recordBytes,
      });
    }

    // Publish parts concurrently (up to 4 at a time)
    for (let i = 0; i < partDescriptors.length; i += 4) {
      const batch = partDescriptors.slice(i, i + 4);
      const results = await Promise.all(batch.map((p) => params.putRecord(p.ipns, p.recordBytes)));
      for (const r of results) {
        if (!r.ok) {
          const fallbackEnv = buildSignedVerdantEnvelope2({
            keys: params.keys,
            payloadKind: params.payloadKind,
            destinationKeyId: params.destinationKeyId,
            relayPayload: params.relayPayload,
            prev: prevRef,
          });
          return {
            ok: false,
            status: r.status,
            envelope: fallbackEnv,
            sequence: params.sequence,
            partsPublished,
            ipnsMailbox: params.keys.ipnsMailbox,
            error: `IPNS part PUT failed with HTTP ${r.status}`,
          };
        }
        partsPublished += 1;
      }
    }

    relayPayloadRef = {
      sha256: bytesToHex(sha256(relayBytes)),
      bytes: relayBytes.length,
      parts: partDescriptors.map(({ ipns, bytes, sha256: partSha }) => ({ ipns, bytes, sha256: partSha })),
    };
  }

  const envelope = buildSignedVerdantEnvelope2({
    keys: params.keys,
    payloadKind: params.payloadKind,
    destinationKeyId: params.destinationKeyId,
    relayPayload: relayPayloadInline,
    relayPayloadRef,
    prev: prevRef,
  });

  const envBytes = textEncoder.encode(JSON.stringify(envelope));
  const headRecord = buildSignedIpnsV2Record({
    ed25519PrivateKey: params.keys.ed25519PrivateKey,
    valueBytes: envBytes,
    sequence: params.sequence,
    ttlSeconds: 60,
    validityHours: 24,
  });

  const headRes = await params.putRecord(params.keys.ipnsMailbox, headRecord);
  return {
    ok: headRes.ok,
    status: headRes.status,
    envelope,
    sequence: params.sequence,
    partsPublished,
    ipnsMailbox: params.keys.ipnsMailbox,
    error: headRes.ok ? undefined : `IPNS head PUT failed with HTTP ${headRes.status}`,
  };
}
