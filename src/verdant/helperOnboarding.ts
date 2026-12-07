/**
 * Sovereign 8-Step VerdantUI Helper Onboarding & Cryptographic Revocation
 *
 * Byte-for-byte wire compatible with `afflom/VerdantUI` (`src/engine/verdantHelperOnboarding.ts`):
 *  - Step 3: `parseAndVerifyHelperInviteToken` parses `#helper-invite=<b64url>` (full URL, hash,
 *    query fragment, or raw base64url token), verifies BLAKE3 canonical JSON digest, verifies
 *    ECDSA P-256 signature against `ownerPublicKeyJwk`, checks expiry, and validates `joinDropKey`.
 *  - Step 5: `createSignedHelperJoinRequest` signs `verdant/helper-join-request/1` with the
 *    profile's newly generated P-256 identity key and `publishHelperJoinRequestToDropMailbox`
 *    wraps it in `verdant/envelope/2` and publishes an IPNS V2 record signed by `joinDropKey`
 *    to `card.joinDropIpnsName` so the human's VerdantUI browser sees the live approval prompt.
 *  - Step 8: `verifyHelperAuthorization` & `verifyHelperRevocation` verify owner-signed grants
 *    and revocations strictly against the pinned `ownerPublicKeyJwk` from the invite card.
 */

import { ed25519 } from '@noble/curves/ed25519.js';
import { p256 } from '@noble/curves/nist.js';
import { blake3 } from '@noble/hashes/blake3.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import {
  base64UrlToBytes,
  buildSignedIpnsV2Record,
  buildSignedVerdantEnvelope2,
  canonicalJson,
  ed25519PublicKeyToIpnsName,
  randomBytes,
  type EcP256PublicJwk,
  type VerdantKeyBundle,
} from './verdantWireCrypto';

export const HELPER_INVITE_SCHEMA = 'verdant/helper-invite/1' as const;
export const HELPER_JOIN_REQUEST_SCHEMA = 'verdant/helper-join-request/1' as const;
export const HELPER_AUTHORIZATION_SCHEMA = 'verdant/helper-authorization/1' as const;
export const HELPER_REVOCATION_SCHEMA = 'verdant/helper-revocation/1' as const;

export type AgentGrantScope = 'chat' | 'propose-branch' | 'read-custody';

const VALID_AGENT_SCOPES: ReadonlySet<string> = new Set<AgentGrantScope>([
  'chat',
  'propose-branch',
  'read-custody',
]);
const IPNS_NAME_RE = /^k51[a-z0-9]{40,80}$/;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export interface SignedHelperInviteCard {
  readonly schema: typeof HELPER_INVITE_SCHEMA;
  readonly inviteId: string;
  readonly ownerPrismId: string;
  readonly ownerIpnsMailbox: string;
  readonly ownerPublicKeyJwk: JsonWebKey;
  readonly ownerHpkePublicKey?: string;
  readonly label: string;
  readonly scopes: readonly AgentGrantScope[];
  readonly releaseSourceUrl: string;
  readonly expectedMcpSha256?: string;
  readonly joinDropIpnsName: string;
  readonly issuedAt: string;
  readonly expiresAt: string;
  readonly digest: string;
  readonly signatureHex: string;
}

export interface HelperInviteLinkPayload {
  readonly card: SignedHelperInviteCard;
  readonly joinDropKey: {
    readonly ipnsName: string;
    readonly publicKeyJwk: JsonWebKey;
    readonly privateKeyJwk: JsonWebKey;
  };
}

export interface SignedHelperJoinRequest {
  readonly schema: typeof HELPER_JOIN_REQUEST_SCHEMA;
  readonly requestId: string;
  readonly inviteId: string;
  readonly ownerPrismId: string;
  readonly helperPrismId: string;
  readonly helperIpnsMailbox: string;
  readonly helperPublicKeyJwk: EcP256PublicJwk;
  readonly helperHpkePublicKey: string;
  readonly label: string;
  readonly scopes: readonly AgentGrantScope[];
  readonly submittedAt: string;
  readonly digest: string;
  readonly signatureHex: string;
}

export interface SignedHelperAuthorization {
  readonly schema: typeof HELPER_AUTHORIZATION_SCHEMA;
  readonly grantId: string;
  readonly inviteId: string;
  readonly ownerPrismId: string;
  readonly ownerPublicKeyJwk: JsonWebKey;
  readonly helperPrismId: string;
  readonly helperIpnsMailbox: string;
  readonly helperPublicKeyJwk: JsonWebKey;
  readonly helperHpkePublicKey: string;
  readonly label: string;
  readonly scopes: readonly AgentGrantScope[];
  readonly issuedAt: string;
  readonly digest: string;
  readonly signatureHex: string;
}

export interface SignedHelperRevocation {
  readonly schema: typeof HELPER_REVOCATION_SCHEMA;
  readonly revocationId: string;
  readonly ownerPrismId: string;
  readonly ownerPublicKeyJwk: JsonWebKey;
  readonly targetPrismId: string;
  readonly targetIpnsMailbox?: string;
  readonly reason: string;
  readonly revokedAt: string;
  readonly digest: string;
  readonly signatureHex: string;
}

export function blake3CanonicalDigest(value: unknown): string {
  const bytes = textEncoder.encode(canonicalJson(value));
  return `blake3:${bytesToHex(blake3(bytes))}`;
}

export function normalizeAgentScopes(scopes?: readonly string[]): AgentGrantScope[] {
  const cleaned = (scopes ?? []).filter((s): s is AgentGrantScope => VALID_AGENT_SCOPES.has(s));
  return cleaned.length > 0 ? [...new Set(cleaned)] : ['chat', 'propose-branch'];
}

function randomPrefixedId(prefix: string): string {
  return `${prefix}-${bytesToHex(randomBytes(8))}`;
}

export function verifyP256DigestSignature(
  publicKeyJwk: JsonWebKey | undefined,
  digest: string,
  signatureHex: string,
): boolean {
  try {
    if (!publicKeyJwk || typeof publicKeyJwk.x !== 'string' || typeof publicKeyJwk.y !== 'string') {
      return false;
    }
    const cleanSig = signatureHex.trim();
    if (!cleanSig || cleanSig.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(cleanSig)) {
      return false;
    }
    const xBytes = base64UrlToBytes(publicKeyJwk.x);
    const yBytes = base64UrlToBytes(publicKeyJwk.y);
    if (xBytes.length !== 32 || yBytes.length !== 32) return false;
    const pubUncomp = new Uint8Array(65);
    pubUncomp[0] = 0x04;
    pubUncomp.set(xBytes, 1);
    pubUncomp.set(yBytes, 33);
    const sigBytes = hexToBytes(cleanSig);
    return p256.verify(sigBytes, textEncoder.encode(digest), pubUncomp, {
      prehash: true,
      lowS: false,
    });
  } catch {
    return false;
  }
}

export function signP256Digest(p256PrivateKey: Uint8Array, digest: string): string {
  const sigBytes = p256.sign(textEncoder.encode(digest), p256PrivateKey, {
    prehash: true,
    format: 'compact',
  });
  return bytesToHex(sigBytes);
}

/**
 * Extracts the base64url `helper-invite` payload from:
 * - Full VerdantUI URL: `https://afflom.github.io/VerdantUI/#helper-invite=<b64url>`
 * - Fragment: `#helper-invite=<b64url>`
 * - Parameter string: `helper-invite=<b64url>`
 * - CLI command snippet containing `--join <url>`
 * - Bare base64url JSON string
 */
function extractEncodedInviteToken(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // Allow users to paste a full command snippet or URL containing `#helper-invite=`
  const inlineMatch = trimmed.match(/helper-invite=([A-Za-z0-9_-]+)/);
  if (inlineMatch?.[1]) {
    return inlineMatch[1];
  }

  // Reject dangerous URL schemes outright
  if (/^(javascript|data|vbscript):/i.test(trimmed)) {
    return null;
  }

  // Try URL fragment/query parsing
  const hashIdx = trimmed.indexOf('#');
  if (hashIdx >= 0) {
    const params = new URLSearchParams(trimmed.slice(hashIdx + 1));
    const enc = params.get('helper-invite');
    if (enc) return enc.trim();
  }

  // Raw base64url token directly
  if (/^[A-Za-z0-9_-]{40,}$/.test(trimmed)) {
    return trimmed;
  }
  return null;
}

export function extractEd25519PrivateSeedFromJwk(privateKeyJwk: JsonWebKey | undefined): Uint8Array | null {
  if (!privateKeyJwk || typeof privateKeyJwk.d !== 'string') return null;
  try {
    const raw = base64UrlToBytes(privateKeyJwk.d);
    return raw.length === 32 ? raw : null;
  } catch {
    return null;
  }
}

export type ParseHelperInviteResult =
  | {
      readonly ok: true;
      readonly payload: HelperInviteLinkPayload;
      readonly joinDropEd25519Seed: Uint8Array;
    }
  | { readonly ok: false; readonly reason: string };

/**
 * Step 3: Parse and cryptographically verify a VerdantUI helper join link/token.
 */
export function parseAndVerifyHelperInviteToken(
  rawInput: string,
  nowMs = Date.now(),
): ParseHelperInviteResult {
  const encoded = extractEncodedInviteToken(rawInput);
  if (!encoded) {
    return {
      ok: false,
      reason: 'Enter a valid VerdantUI helper join link (#helper-invite=...) or join token.',
    };
  }

  let payload: HelperInviteLinkPayload;
  try {
    const jsonText = textDecoder.decode(base64UrlToBytes(encoded));
    payload = JSON.parse(jsonText) as HelperInviteLinkPayload;
  } catch {
    return { ok: false, reason: 'Malformed helper join token payload.' };
  }

  const card = payload?.card;
  if (!card || card.schema !== HELPER_INVITE_SCHEMA) {
    return { ok: false, reason: `Unsupported invite schema (expected ${HELPER_INVITE_SCHEMA}).` };
  }
  if (!card.inviteId || !card.ownerPrismId || !card.ownerPublicKeyJwk) {
    return { ok: false, reason: 'Helper join token is missing required owner identity fields.' };
  }
  if (!IPNS_NAME_RE.test(card.ownerIpnsMailbox) || !IPNS_NAME_RE.test(card.joinDropIpnsName)) {
    return { ok: false, reason: 'Invalid IPNS mailbox address inside helper join token.' };
  }
  if (!payload.joinDropKey || payload.joinDropKey.ipnsName !== card.joinDropIpnsName) {
    return { ok: false, reason: 'Join drop key does not match the signed invite drop mailbox.' };
  }

  const dropSeed = extractEd25519PrivateSeedFromJwk(payload.joinDropKey.privateKeyJwk);
  if (!dropSeed) {
    return { ok: false, reason: 'Invalid Ed25519 drop key inside helper join token.' };
  }
  const derivedDropIpns = ed25519PublicKeyToIpnsName(ed25519.getPublicKey(dropSeed));
  if (derivedDropIpns !== card.joinDropIpnsName) {
    return { ok: false, reason: 'Drop key does not derive the signed join drop IPNS mailbox.' };
  }

  const expMs = Date.parse(card.expiresAt);
  if (!Number.isFinite(expMs) || expMs <= nowMs) {
    return { ok: false, reason: 'This helper join link has expired. Generate a fresh link in VerdantUI.' };
  }

  const unsigned = {
    schema: card.schema,
    inviteId: card.inviteId,
    ownerPrismId: card.ownerPrismId,
    ownerIpnsMailbox: card.ownerIpnsMailbox,
    ownerPublicKeyJwk: card.ownerPublicKeyJwk,
    ...(card.ownerHpkePublicKey ? { ownerHpkePublicKey: card.ownerHpkePublicKey } : {}),
    label: card.label,
    scopes: card.scopes,
    releaseSourceUrl: card.releaseSourceUrl,
    ...(card.expectedMcpSha256 ? { expectedMcpSha256: card.expectedMcpSha256 } : {}),
    joinDropIpnsName: card.joinDropIpnsName,
    issuedAt: card.issuedAt,
    expiresAt: card.expiresAt,
  };

  const expectedDigest = blake3CanonicalDigest(unsigned);
  if (expectedDigest !== card.digest) {
    return { ok: false, reason: 'Helper join token digest verification failed.' };
  }

  const sigValid = verifyP256DigestSignature(card.ownerPublicKeyJwk, card.digest, card.signatureHex);
  if (!sigValid) {
    return { ok: false, reason: 'Helper join token owner signature verification failed.' };
  }

  return { ok: true, payload, joinDropEd25519Seed: dropSeed };
}

/**
 * Step 5: Build and sign `verdant/helper-join-request/1` with the sandboxed profile's fresh P-256 key.
 */
export function createSignedHelperJoinRequest(params: {
  readonly invite: SignedHelperInviteCard;
  readonly helperKeys: VerdantKeyBundle;
  readonly label?: string;
}): SignedHelperJoinRequest {
  const unsigned = {
    schema: HELPER_JOIN_REQUEST_SCHEMA,
    requestId: randomPrefixedId('hreq'),
    inviteId: params.invite.inviteId,
    ownerPrismId: params.invite.ownerPrismId,
    helperPrismId: params.helperKeys.prismId,
    helperIpnsMailbox: params.helperKeys.ipnsMailbox,
    helperPublicKeyJwk: params.helperKeys.publicKeyJwk,
    helperHpkePublicKey: params.helperKeys.hpkePublicKeyB64,
    label: params.label?.trim() || params.invite.label || params.helperKeys.label,
    scopes: normalizeAgentScopes(params.invite.scopes),
    submittedAt: new Date().toISOString(),
  };

  const digest = blake3CanonicalDigest(unsigned);
  const signatureHex = signP256Digest(params.helperKeys.p256PrivateKey, digest);
  return { ...unsigned, digest, signatureHex };
}

/**
 * Step 5/6 transport: Wrap the signed join request in a signed `verdant/envelope/2`,
 * sign an IPNS V2 record with the invite's one-time `joinDropEd25519Seed`, and publish
 * to `invite.joinDropIpnsName` so the human's VerdantUI browser polls and displays it.
 */
export async function publishHelperJoinRequestToDropMailbox(params: {
  readonly invite: SignedHelperInviteCard;
  readonly joinDropEd25519Seed: Uint8Array;
  readonly helperKeys: VerdantKeyBundle;
  readonly joinRequest: SignedHelperJoinRequest;
  readonly putRecord: (ipnsName: string, recordBytes: Uint8Array) => Promise<{ ok: boolean; status: number }>;
}): Promise<{
  readonly ok: boolean;
  readonly status: number;
  readonly envelopeId: string;
  readonly signedRecordBytes: Uint8Array;
  readonly error?: string;
}> {
  const envelope = buildSignedVerdantEnvelope2({
    keys: params.helperKeys,
    payloadKind: 'catalog-pin',
    destinationKeyId: params.invite.ownerPrismId,
    // VerdantUI keeps a mailbox head only when the envelope names the mailbox it was read from.
    publishedMailbox: params.invite.joinDropIpnsName,
    relayPayload: {
      type: HELPER_JOIN_REQUEST_SCHEMA,
      helperJoinRequest: params.joinRequest,
    },
  });

  const envBytes = textEncoder.encode(JSON.stringify(envelope));
  const recordBytes = buildSignedIpnsV2Record({
    ed25519PrivateKey: params.joinDropEd25519Seed,
    valueBytes: envBytes,
    sequence: 1,
    ttlSeconds: 60,
    validityHours: 24,
  });

  const res = await params.putRecord(params.invite.joinDropIpnsName, recordBytes);
  return {
    ok: res.ok,
    status: res.status,
    envelopeId: envelope.id,
    signedRecordBytes: recordBytes,
    error: res.ok ? undefined : `IPNS drop mailbox PUT returned HTTP ${res.status}`,
  };
}

/**
 * Step 8: Verify an owner-signed `verdant/helper-authorization/1` against the pinned owner key.
 */
export function verifyHelperAuthorization(params: {
  readonly authz: SignedHelperAuthorization;
  readonly expectedOwnerKey: { readonly x?: string; readonly y?: string };
  readonly expectedHelperPrismId: string;
  readonly revokedPrismIds: ReadonlySet<string>;
}): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const a = params.authz;
  if (!a || a.schema !== HELPER_AUTHORIZATION_SCHEMA) {
    return { ok: false, reason: 'ERR_INVALID_AUTHZ_SCHEMA' };
  }
  if (params.revokedPrismIds.has(a.helperPrismId)) {
    return { ok: false, reason: `ERR_HELPER_REVOKED: ${a.helperPrismId} has been revoked` };
  }
  if (a.helperPrismId !== params.expectedHelperPrismId) {
    return { ok: false, reason: 'ERR_AUTHZ_HELPER_MISMATCH' };
  }
  if (
    a.ownerPublicKeyJwk?.x !== params.expectedOwnerKey.x ||
    a.ownerPublicKeyJwk?.y !== params.expectedOwnerKey.y
  ) {
    return { ok: false, reason: 'ERR_AUTHZ_UNTRUSTED_OWNER_KEY' };
  }

  const unsigned = {
    schema: a.schema,
    grantId: a.grantId,
    inviteId: a.inviteId,
    ownerPrismId: a.ownerPrismId,
    ownerPublicKeyJwk: a.ownerPublicKeyJwk,
    helperPrismId: a.helperPrismId,
    helperIpnsMailbox: a.helperIpnsMailbox,
    helperPublicKeyJwk: a.helperPublicKeyJwk,
    helperHpkePublicKey: a.helperHpkePublicKey,
    label: a.label,
    scopes: a.scopes,
    issuedAt: a.issuedAt,
  };

  if (blake3CanonicalDigest(unsigned) !== a.digest) {
    return { ok: false, reason: 'ERR_AUTHZ_DIGEST_MISMATCH' };
  }
  if (!verifyP256DigestSignature(a.ownerPublicKeyJwk, a.digest, a.signatureHex)) {
    return { ok: false, reason: 'ERR_AUTHZ_SIGNATURE_INVALID' };
  }
  return { ok: true };
}

/**
 * Cryptographic Revocation: Verify `verdant/helper-revocation/1` against the pinned owner key.
 */
export function verifyHelperRevocation(params: {
  readonly revocation: SignedHelperRevocation;
  readonly expectedOwnerKey: { readonly x?: string; readonly y?: string };
}): { readonly ok: true } | { readonly ok: false; readonly reason: string } {
  const r = params.revocation;
  if (!r || r.schema !== HELPER_REVOCATION_SCHEMA || !r.targetPrismId) {
    return { ok: false, reason: 'ERR_INVALID_REVOCATION_SCHEMA' };
  }
  if (
    r.ownerPublicKeyJwk?.x !== params.expectedOwnerKey.x ||
    r.ownerPublicKeyJwk?.y !== params.expectedOwnerKey.y
  ) {
    return { ok: false, reason: 'ERR_REVOCATION_UNTRUSTED_SIGNER' };
  }

  const unsigned = {
    schema: r.schema,
    revocationId: r.revocationId,
    ownerPrismId: r.ownerPrismId,
    ownerPublicKeyJwk: r.ownerPublicKeyJwk,
    targetPrismId: r.targetPrismId,
    ...(r.targetIpnsMailbox ? { targetIpnsMailbox: r.targetIpnsMailbox } : {}),
    reason: r.reason,
    revokedAt: r.revokedAt,
  };

  if (blake3CanonicalDigest(unsigned) !== r.digest) {
    return { ok: false, reason: 'ERR_REVOCATION_DIGEST_MISMATCH' };
  }
  if (!verifyP256DigestSignature(r.ownerPublicKeyJwk, r.digest, r.signatureHex)) {
    return { ok: false, reason: 'ERR_REVOCATION_SIGNATURE_INVALID' };
  }
  return { ok: true };
}
