/**
 * Authenticity checks for everything read off the public IPNS routers.
 *
 * A router can serve any bytes, so a record is trusted only after:
 *  1. its IPNS V2 Ed25519 signature verifies under the key the `k51…` name encodes, and the
 *     inline payload we read is the one the signed CBOR `data` carries;
 *  2. the `verdant/envelope/2` inside it has the BLAKE3 digest, id and P-256 signature it claims;
 *  3. the sender Prism ID binds the P-256 key that signed (SHA-256 of `{x,y}`, 8 hex), and, for a
 *     peer whose key is already pinned (the owner, from the signed invite), that key is the one.
 */

import { ed25519 } from '@noble/curves/ed25519.js';
import { p256 } from '@noble/curves/nist.js';
import { blake3 } from '@noble/hashes/blake3.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { base64UrlToBytes, canonicalJson } from './verdantWireCrypto';

const te = new TextEncoder();
const BASE36 = '0123456789abcdefghijklmnopqrstuvwxyz';
const IPNS_SIG_PREFIX = te.encode('ipns-signature:');

function base36Decode(str: string): Uint8Array {
  let val = 0n;
  for (const ch of str.toLowerCase()) {
    const d = BASE36.indexOf(ch);
    if (d < 0) throw new Error('invalid base36');
    val = val * 36n + BigInt(d);
  }
  const hex = val.toString(16);
  const padded = hex.length % 2 ? `0${hex}` : hex;
  return hexToBytes(padded);
}

/** Ed25519 public key behind a `k51…` identity libp2p-key IPNS name, or null. */
export function ed25519KeyFromIpnsName(ipnsName: string): Uint8Array | null {
  try {
    if (!ipnsName.startsWith('k')) return null;
    const raw = base36Decode(ipnsName.slice(1));
    // CIDv1 (0x01), libp2p-key (0x72), identity multihash (0x00), length 36, protobuf 08 01 12 20 <32>
    if (raw.length !== 40 || raw[0] !== 0x01 || raw[1] !== 0x72 || raw[2] !== 0x00 || raw[3] !== 36) return null;
    if (raw[4] !== 0x08 || raw[5] !== 0x01 || raw[6] !== 0x12 || raw[7] !== 0x20) return null;
    return raw.slice(8, 40);
  } catch {
    return null;
  }
}

function readVarint(b: Uint8Array, at: number): { value: number; next: number } | null {
  let value = 0;
  let shift = 0;
  let i = at;
  while (i < b.length && shift < 35) {
    const byte = b[i++];
    value += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) return { value, next: i };
    shift += 7;
  }
  return null;
}

function indexOfBytes(hay: Uint8Array, needle: Uint8Array): number {
  outer: for (let i = 0; i + needle.length <= hay.length; i += 1) {
    for (let j = 0; j < needle.length; j += 1) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}

/**
 * Verifies an IPNS V2 record against its name. `inlineValue` is the `/ipfs/b…` string the caller
 * will read the payload from; it must sit inside the signed data, not only in a legacy field.
 */
export function verifyIpnsV2Record(
  ipnsName: string,
  record: Uint8Array,
  inlineValue: string,
): { ok: true } | { ok: false; reason: string } {
  const pub = ed25519KeyFromIpnsName(ipnsName);
  if (!pub) return { ok: false, reason: 'IPNS name is not an Ed25519 identity key' };
  let sig: Uint8Array | null = null;
  let data: Uint8Array | null = null;
  let pos = 0;
  while (pos < record.length) {
    const tag = readVarint(record, pos);
    if (!tag) return { ok: false, reason: 'malformed IPNS protobuf' };
    pos = tag.next;
    const field = Math.floor(tag.value / 8);
    const wire = tag.value & 7;
    if (wire === 0) {
      const v = readVarint(record, pos);
      if (!v) return { ok: false, reason: 'malformed IPNS protobuf' };
      pos = v.next;
    } else if (wire === 2) {
      const len = readVarint(record, pos);
      if (!len || len.next + len.value > record.length) return { ok: false, reason: 'truncated IPNS field' };
      const slice = record.subarray(len.next, len.next + len.value);
      pos = len.next + len.value;
      if (field === 8) sig = slice;
      if (field === 9) data = slice;
    } else {
      return { ok: false, reason: 'unsupported IPNS wire type' };
    }
  }
  if (!sig || !data) return { ok: false, reason: 'IPNS record lacks signatureV2 or data' };
  const message = new Uint8Array(IPNS_SIG_PREFIX.length + data.length);
  message.set(IPNS_SIG_PREFIX, 0);
  message.set(data, IPNS_SIG_PREFIX.length);
  let valid = false;
  try {
    valid = ed25519.verify(sig, message, pub);
  } catch {
    valid = false;
  }
  if (!valid) return { ok: false, reason: 'IPNS V2 signature invalid for this name' };
  if (indexOfBytes(data, te.encode(inlineValue)) < 0) {
    return { ok: false, reason: 'inline payload is not the signed IPNS value' };
  }
  return { ok: true };
}

/** A Prism ID ends in the first 8 hex of SHA-256 over `{"x":…,"y":…}` of its P-256 key. */
export function prismIdBindsP256Key(prismId: string, jwk: { x?: string; y?: string } | undefined): boolean {
  if (!jwk?.x || !jwk?.y) return false;
  const m = /^prism:(?:[a-z0-9-]+-)?([0-9a-f]{8})$/i.exec(prismId.trim());
  if (!m) return false;
  const fp = bytesToHex(sha256(te.encode(JSON.stringify({ x: jwk.x, y: jwk.y })))).slice(0, 8);
  return m[1].toLowerCase() === fp;
}

export function sameP256Key(
  a: { x?: string; y?: string } | undefined,
  b: { x?: string; y?: string } | undefined,
): boolean {
  return Boolean(a?.x && a?.y && a.x === b?.x && a.y === b?.y);
}

function verifyP256(jwk: { x?: string; y?: string }, message: Uint8Array, sigHex: string): boolean {
  try {
    if (!jwk.x || !jwk.y || !/^[0-9a-f]+$/i.test(sigHex) || sigHex.length % 2) return false;
    const xb = base64UrlToBytes(jwk.x);
    const yb = base64UrlToBytes(jwk.y);
    if (xb.length !== 32 || yb.length !== 32) return false;
    const pub = new Uint8Array(65);
    pub[0] = 4;
    pub.set(xb, 1);
    pub.set(yb, 33);
    return p256.verify(hexToBytes(sigHex), message, pub, { prehash: true, lowS: false });
  } catch {
    return false;
  }
}

export interface AuthenticEnvelope {
  readonly ok: boolean;
  readonly reason: string;
  readonly signerKey?: { x?: string; y?: string };
}

/**
 * Verifies a `verdant/envelope/2`: canonical BLAKE3 digest, deterministic id, P-256 signature over
 * the digest string, sender Prism ID bound to the signing key, and the expected sender.
 */
export function verifyEnvelope2Authentic(
  raw: unknown,
  opts: { expectedSender?: string; pinnedKey?: { x?: string; y?: string } } = {},
): AuthenticEnvelope {
  if (!raw || typeof raw !== 'object') return { ok: false, reason: 'envelope is not an object' };
  const e = raw as Record<string, unknown>;
  if (e.schema !== 'verdant/envelope/2') return { ok: false, reason: 'not a verdant/envelope/2' };
  const { id, digest, signatures, publicKeyJwk, ...unsigned } = e as {
    id?: string;
    digest?: string;
    signatures?: { p256Hex?: string };
    publicKeyJwk?: { x?: string; y?: string };
    [k: string]: unknown;
  };
  if (typeof digest !== 'string' || typeof id !== 'string') return { ok: false, reason: 'missing digest or id' };
  const sender = typeof e.senderPrismId === 'string' ? e.senderPrismId : '';
  if (opts.expectedSender && sender !== opts.expectedSender) {
    return { ok: false, reason: `envelope sender ${sender} is not the mailbox owner ${opts.expectedSender}` };
  }
  const expected = `blake3:${bytesToHex(blake3(te.encode(canonicalJson(unsigned))))}`;
  if (digest !== expected || id !== `env-${expected.slice(7, 19)}`) {
    return { ok: false, reason: 'envelope digest or id mismatch' };
  }
  if (!publicKeyJwk || typeof signatures?.p256Hex !== 'string') return { ok: false, reason: 'missing signature' };
  if (!verifyP256(publicKeyJwk, te.encode(digest), signatures.p256Hex)) {
    return { ok: false, reason: 'envelope P-256 signature invalid' };
  }
  if (opts.pinnedKey) {
    if (!sameP256Key(publicKeyJwk, opts.pinnedKey)) return { ok: false, reason: 'signing key is not the pinned key' };
  } else if (!prismIdBindsP256Key(sender, publicKeyJwk)) {
    return { ok: false, reason: 'sender Prism ID does not bind the signing key' };
  }
  return { ok: true, reason: 'ok', signerKey: { x: publicKeyJwk.x, y: publicKeyJwk.y } };
}
