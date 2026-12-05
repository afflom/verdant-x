/**
 * IPNS V2 records, identity-hash CIDv1 and Ed25519 `k51…` names.
 *
 * Mechanically extracted, unmodified, from afflom/verdantui @592353e
 * `src/engine/verdantOpenTransport.ts` (Apache-2.0) so that verdant-x speaks the
 * exact wire format the Verdant mailboxes use. Do not hand-edit the extracted
 * region; re-extract when the upstream release changes.
 */
const BASE32_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567';
const BASE32_LOOKUP = new Map<string, number>(
  Array.from(BASE32_ALPHABET).map((ch, idx) => [ch, idx]),
);
export function encodeVarint(n: number): Uint8Array {
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`refused: invalid unsigned varint ${n}`);
  }
  const out: number[] = [];
  let v = n;
  while (v >= 0x80) {
    out.push((v & 0x7f) | 0x80);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return new Uint8Array(out);
}

export function decodeVarint(bytes: Uint8Array, offset: number): { readonly value: number; readonly nextOffset: number } {
  let value = 0;
  let shift = 1;
  let pos = offset;
  while (pos < bytes.byteLength) {
    const b = bytes[pos++];
    value += (b & 0x7f) * shift;
    if ((b & 0x80) === 0) {
      return { value, nextOffset: pos };
    }
    shift *= 128;
    if (shift > Number.MAX_SAFE_INTEGER) {
      throw new Error('refused: varint overflow');
    }
  }
  throw new Error('refused: truncated varint');
}

export function base32EncodeLower(bytes: Uint8Array): string {
  let out = '';
  let bits = 0;
  let buffer = 0;
  for (let i = 0; i < bytes.byteLength; i++) {
    buffer = (buffer << 8) | bytes[i];
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32_ALPHABET[(buffer >>> bits) & 31];
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[(buffer << (5 - bits)) & 31];
  }
  return out;
}

export function base32DecodeLower(str: string): Uint8Array {
  const out: number[] = [];
  let bits = 0;
  let buffer = 0;
  for (let i = 0; i < str.length; i++) {
    const val = BASE32_LOOKUP.get(str[i]);
    if (val === undefined) {
      throw new Error(`refused: invalid base32 character "${str[i]}"`);
    }
    buffer = (buffer << 5) | val;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >>> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

function encodeCborUint(major: number, value: number): Uint8Array {
  const mt = major << 5;
  if (value < 24) return new Uint8Array([mt | value]);
  if (value < 0x100) return new Uint8Array([mt | 24, value]);
  if (value < 0x10000) return new Uint8Array([mt | 25, (value >>> 8) & 0xff, value & 0xff]);
  return new Uint8Array([
    mt | 26,
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ]);
}

export function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  return out;
}
const textEncoder = new TextEncoder();
// ---------------------------------------------------------------------------

const MULTICODEC_LIBP2P_KEY = 0x72;
const MULTICODEC_RAW = 0x55;
const MULTIHASH_IDENTITY = 0x00;

function pbVarintField(fieldNumber: number, value: bigint | number): Uint8Array {
  const tag = encodeVarint((fieldNumber << 3) | 0);
  const v = typeof value === 'bigint' ? encodeBigVarint(value) : encodeVarint(value);
  return concatBytes([tag, v]);
}

function pbBytesField(fieldNumber: number, payload: Uint8Array): Uint8Array {
  return concatBytes([encodeVarint((fieldNumber << 3) | 2), encodeVarint(payload.byteLength), payload]);
}

function encodeBigVarint(value: bigint): Uint8Array {
  if (value < 0n) throw new Error('refused: negative bigint varint');
  const out: number[] = [];
  let v = value;
  while (v >= 0x80n) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
  return new Uint8Array(out);
}

function encodeCborBigUint(major: number, value: bigint | number): Uint8Array {
  const v = typeof value === 'bigint' ? value : BigInt(value);
  if (v < 24n) return new Uint8Array([(major << 5) | Number(v)]);
  if (v < 256n) return new Uint8Array([(major << 5) | 24, Number(v)]);
  if (v < 65536n) {
    const b = new Uint8Array(3);
    b[0] = (major << 5) | 25;
    new DataView(b.buffer).setUint16(1, Number(v), false);
    return b;
  }
  if (v < 0x100000000n) {
    const b = new Uint8Array(5);
    b[0] = (major << 5) | 26;
    new DataView(b.buffer).setUint32(1, Number(v), false);
    return b;
  }
  const b = new Uint8Array(9);
  b[0] = (major << 5) | 27;
  new DataView(b.buffer).setBigUint64(1, v, false);
  return b;
}

function encodeCborText(s: string): Uint8Array {
  const b = textEncoder.encode(s);
  return concatBytes([encodeCborBigUint(3, b.byteLength), b]);
}

function encodeCborBytes(b: Uint8Array): Uint8Array {
  return concatBytes([encodeCborBigUint(2, b.byteLength), b]);
}

/**
 * Encodes small bytes directly inside an identity-hash CIDv1 (`raw` + `identity`, `bafkq...`).
 * Allows HTTP-only hosts to embed signed envelopes (<= 8 KiB) inside IPNS V2 records
 * without needing any external block server.
 */
export function encodeIdentityCidV1(bytes: Uint8Array): string {
  if (bytes.byteLength > 8192) {
    throw new Error(`refused: identity CID payload ${bytes.byteLength} exceeds 8192-byte limit`);
  }
  const cidBytes = concatBytes([
    new Uint8Array([0x01, MULTICODEC_RAW, MULTIHASH_IDENTITY]),
    encodeVarint(bytes.byteLength),
    bytes,
  ]);
  return `b${base32EncodeLower(cidBytes)}`;
}

/**
 * Decodes an identity-hash CIDv1 (`raw` + `identity`, `bafkq...`) back to exact bytes.
 */
export function decodeIdentityCidV1(cid: string): Uint8Array {
  const clean = cid.trim();
  if (!clean.startsWith('b')) throw new Error('refused: identity CID must be base32lower');
  const raw = base32DecodeLower(clean.slice(1));
  if (raw.byteLength < 4 || raw[0] !== 0x01 || raw[1] !== MULTICODEC_RAW || raw[2] !== MULTIHASH_IDENTITY) {
    throw new Error('refused: not a CIDv1 raw+identity CID');
  }
  const len = decodeVarint(raw, 3);
  const start = len.nextOffset;
  if (start + len.value !== raw.byteLength) {
    throw new Error('refused: identity CID length mismatch');
  }
  return raw.slice(start);
}

export interface Ed25519IpnsKeypair {
  readonly schema: 'verdant/ipns-ed25519-key/1';
  readonly ipnsName: string;
  readonly publicKeyJwk: JsonWebKey;
  readonly privateKeyJwk: JsonWebKey;
}

function base36DecodeLower(str: string): Uint8Array {
  const clean = str.toLowerCase();
  let val = 0n;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charCodeAt(i);
    let digit = -1;
    if (ch >= 48 && ch <= 57) digit = ch - 48;
    else if (ch >= 97 && ch <= 122) digit = ch - 87;
    if (digit < 0 || digit >= 36) throw new Error('refused: invalid base36 character');
    val = val * 36n + BigInt(digit);
  }
  const hex = val === 0n ? '00' : val.toString(16);
  const padded = hex.length % 2 === 1 ? `0${hex}` : hex;
  const out = new Uint8Array(padded.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(padded.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function base36EncodeLower(bytes: Uint8Array): string {
  let val = 0n;
  for (let i = 0; i < bytes.length; i++) {
    val = (val << 8n) | BigInt(bytes[i]);
  }
  return val.toString(36);
}

export function deriveEd25519IpnsName(rawPublicKey32: Uint8Array, encoding: 'base36' | 'base32' = 'base36'): string {
  if (rawPublicKey32.byteLength !== 32) {
    throw new Error('refused: Ed25519 raw public key must be 32 bytes');
  }
  // libp2p PublicKey protobuf: Type=Ed25519 (field 1 = 1), Data=rawPub (field 2 = 32 bytes)
  const pbPub = concatBytes([pbVarintField(1, 1), pbBytesField(2, rawPublicKey32)]);
  const cidBytes = concatBytes([
    new Uint8Array([0x01, MULTICODEC_LIBP2P_KEY, MULTIHASH_IDENTITY]),
    encodeVarint(pbPub.byteLength),
    pbPub,
  ]);
  return encoding === 'base36' ? `k${base36EncodeLower(cidBytes)}` : `b${base32EncodeLower(cidBytes)}`;
}

export function extractEd25519PubKeyFromIpnsName(ipnsName: string): Uint8Array {
  const clean = ipnsName.trim();
  let raw: Uint8Array;
  if (clean.startsWith('k')) {
    raw = base36DecodeLower(clean.slice(1));
  } else if (clean.startsWith('b')) {
    raw = base32DecodeLower(clean.slice(1));
  } else {
    throw new Error('refused: IPNS CIDv1 name must start with k (base36) or b (base32lower)');
  }
  if (raw.byteLength < 40 || raw[0] !== 0x01 || raw[1] !== MULTICODEC_LIBP2P_KEY || raw[2] !== MULTIHASH_IDENTITY) {
    throw new Error('refused: IPNS name is not an Ed25519 identity libp2p-key CIDv1');
  }
  const len = decodeVarint(raw, 3);
  const pb = raw.subarray(len.nextOffset, len.nextOffset + len.value);
  // Expect 0x08 0x01 0x12 0x20 <32 bytes>
  if (pb.byteLength !== 36 || pb[0] !== 0x08 || pb[1] !== 0x01 || pb[2] !== 0x12 || pb[3] !== 0x20) {
    throw new Error('refused: unexpected libp2p Ed25519 PublicKey protobuf layout');
  }
  return pb.slice(4, 36);
}

/**
 * Generates an Ed25519 keypair and its canonical CIDv1 `libp2p-key` IPNS name (`bafzaaj...`).
 */
export async function createEd25519IpnsKeypair(): Promise<Ed25519IpnsKeypair> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('refused: WebCrypto SubtleCrypto unavailable');
  const kp = (await subtle.generateKey('Ed25519', true, ['sign', 'verify'])) as CryptoKeyPair;
  const rawPub = new Uint8Array(await subtle.exportKey('raw', kp.publicKey));
  const publicKeyJwk = await subtle.exportKey('jwk', kp.publicKey);
  const privateKeyJwk = await subtle.exportKey('jwk', kp.privateKey);
  return {
    schema: 'verdant/ipns-ed25519-key/1',
    ipnsName: deriveEd25519IpnsName(rawPub),
    publicKeyJwk,
    privateKeyJwk,
  };
}

/**
 * Creates a spec-compliant Ed25519-signed IPNS V2 protobuf record (`signatureV2` + DAG-CBOR `data`),
 * accepted directly by public IPFS Delegated Routing V1 (`PUT /routing/v1/ipns/<name>`).
 */
export async function createSignedIpnsV2Record(opts: {
  readonly privateKeyJwk: JsonWebKey;
  readonly value: string;
  readonly sequence: number | bigint;
  readonly ttlMs?: number;
  readonly validityMs?: number;
  readonly nowMs?: number;
  /** Emit a compact V2-only IPNS record (fields 8 & 9 only) so embedded identity-CIDs up to 4.8 KiB stay under the 10 KiB IPNS cap. */
  readonly v2Only?: boolean;
}): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('refused: WebCrypto SubtleCrypto unavailable');
  const key = await subtle.importKey('jwk', opts.privateKeyJwk, 'Ed25519', false, ['sign']);
  const now = opts.nowMs ?? Date.now();
  const validityIso = new Date(now + (opts.validityMs ?? 24 * 3600_000))
    .toISOString()
    .replace('Z', '000000Z');
  const valueBuf = textEncoder.encode(opts.value);
  const validityBuf = textEncoder.encode(validityIso);
  const seq = BigInt(opts.sequence);
  const ttlNs = BigInt(Math.max(1000, opts.ttlMs ?? 300_000)) * 1_000_000n;

  // RFC 7049 / DAG-CBOR canonical key order (by byte length, then lex):
  // TTL(3), Value(5), Sequence(8), Validity(8), ValidityType(12)
  const cborData = concatBytes([
    encodeCborBigUint(5, 5),
    encodeCborText('TTL'),
    encodeCborBigUint(0, ttlNs),
    encodeCborText('Value'),
    encodeCborBytes(valueBuf),
    encodeCborText('Sequence'),
    encodeCborBigUint(0, seq),
    encodeCborText('Validity'),
    encodeCborBytes(validityBuf),
    encodeCborText('ValidityType'),
    encodeCborBigUint(0, 0),
  ]);

  const sigInput = concatBytes([textEncoder.encode('ipns-signature:'), cborData]);
  const sigBuf = new Uint8Array(
    await subtle.sign(
      'Ed25519',
      key,
      sigInput.buffer.slice(sigInput.byteOffset, sigInput.byteOffset + sigInput.byteLength) as ArrayBuffer,
    ),
  );

  if (opts.v2Only) {
    return concatBytes([pbBytesField(8, sigBuf), pbBytesField(9, cborData)]);
  }
  return concatBytes([
    pbBytesField(1, valueBuf),
    pbVarintField(3, 0),
    pbBytesField(4, validityBuf),
    pbVarintField(5, seq),
    pbVarintField(6, ttlNs),
    pbBytesField(8, sigBuf),
    pbBytesField(9, cborData),
  ]);
}

export interface VerifiedIpnsV2Record {
  readonly ok: boolean;
  readonly reason: string;
  readonly ipnsName: string;
  readonly value?: string;
  readonly sequence?: number;
  readonly validity?: string;
  readonly embeddedBytes?: Uint8Array;
}

function decodeCborMap(bytes: Uint8Array): Record<string, unknown> {
  let pos = 0;
  const readLen = (additional: number): number => {
    if (additional < 24) return additional;
    if (additional === 24) return bytes[pos++];
    if (additional === 25) {
      const v = new DataView(bytes.buffer, bytes.byteOffset + pos, 2).getUint16(0, false);
      pos += 2;
      return v;
    }
    if (additional === 26) {
      const v = new DataView(bytes.buffer, bytes.byteOffset + pos, 4).getUint32(0, false);
      pos += 4;
      return v;
    }
    if (additional === 27) {
      const v = new DataView(bytes.buffer, bytes.byteOffset + pos, 8).getBigUint64(0, false);
      pos += 8;
      return Number(v);
    }
    throw new Error(`refused: unsupported CBOR length info ${additional}`);
  };
  const readVal = (): unknown => {
    const hdr = bytes[pos++];
    const major = hdr >>> 5;
    const info = hdr & 0x1f;
    if (major === 0) return readLen(info);
    if (major === 1) return -1 - readLen(info);
    if (major === 2) {
      const len = readLen(info);
      const slice = bytes.slice(pos, pos + len);
      pos += len;
      return slice;
    }
    if (major === 3) {
      const len = readLen(info);
      const text = new TextDecoder().decode(bytes.subarray(pos, pos + len));
      pos += len;
      return text;
    }
    if (major === 4) {
      const len = readLen(info);
      const arr: unknown[] = [];
      for (let i = 0; i < len; i++) arr.push(readVal());
      return arr;
    }
    if (major === 5) {
      const len = readLen(info);
      const obj: Record<string, unknown> = {};
      for (let i = 0; i < len; i++) {
        const k = String(readVal());
        obj[k] = readVal();
      }
      return obj;
    }
    throw new Error(`refused: unsupported CBOR major type ${major}`);
  };
  const parsed = readVal();
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('refused: IPNS V2 CBOR data must be a map');
  }
  return parsed as Record<string, unknown>;
}

/**
 * Cryptographically verifies an IPNS V2 protobuf record (including V2-only records where
 * `Value`, `Sequence`, and `Validity` live solely inside CBOR `data` field 9) against its
 * `k51...` / `bafzaaj...` Ed25519 IPNS name, and decodes any embedded `/ipfs/bafkq...`
 * identity-CIDv1 bytes.
 */
export async function verifyAndDecodeIpnsV2Record(
  ipnsName: string,
  recordBytes: Uint8Array,
  options?: { readonly requireSignedFields?: boolean },
): Promise<VerifiedIpnsV2Record> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return { ok: false, reason: 'WebCrypto unavailable', ipnsName };

  let rawPub: Uint8Array;
  try {
    rawPub = extractEd25519PubKeyFromIpnsName(ipnsName);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'invalid IPNS name', ipnsName };
  }

  // Minimal protobuf wire parser for IPNS V2 fields
  let pos = 0;
  let valueBytes: Uint8Array | null = null;
  let validityBytes: Uint8Array | null = null;
  let seq = 0;
  let sigV2: Uint8Array | null = null;
  let cborData: Uint8Array | null = null;

  try {
    while (pos < recordBytes.byteLength) {
      const tag = decodeVarint(recordBytes, pos);
      pos = tag.nextOffset;
      const fieldNum = tag.value >>> 3;
      const wireType = tag.value & 0x07;
      if (wireType === 0) {
        let val = 0n;
        let shift = 0n;
        while (pos < recordBytes.byteLength) {
          const b = recordBytes[pos++];
          val |= BigInt(b & 0x7f) << shift;
          if ((b & 0x80) === 0) break;
          shift += 7n;
        }
        if (fieldNum === 5) seq = Number(val);
      } else if (wireType === 2) {
        const len = decodeVarint(recordBytes, pos);
        pos = len.nextOffset;
        if (pos + len.value > recordBytes.byteLength) {
          return { ok: false, reason: 'truncated protobuf field', ipnsName };
        }
        const slice = recordBytes.subarray(pos, pos + len.value);
        pos += len.value;
        if (fieldNum === 1) valueBytes = slice;
        else if (fieldNum === 4) validityBytes = slice;
        else if (fieldNum === 8) sigV2 = slice;
        else if (fieldNum === 9) cborData = slice;
      } else {
        return { ok: false, reason: `unsupported protobuf wire type ${wireType}`, ipnsName };
      }
    }
  } catch {
    return { ok: false, reason: 'malformed IPNS protobuf', ipnsName };
  }

  if (!sigV2 || !cborData) {
    return { ok: false, reason: 'missing required IPNS V2 fields (signatureV2, data)', ipnsName };
  }

  const pubKey = await subtle.importKey(
    'raw',
    rawPub.buffer.slice(rawPub.byteOffset, rawPub.byteOffset + rawPub.byteLength) as ArrayBuffer,
    'Ed25519',
    false,
    ['verify'],
  );
  const sigInput = concatBytes([textEncoder.encode('ipns-signature:'), cborData]);
  const valid = await subtle.verify(
    'Ed25519',
    pubKey,
    sigV2.buffer.slice(sigV2.byteOffset, sigV2.byteOffset + sigV2.byteLength) as ArrayBuffer,
    sigInput.buffer.slice(sigInput.byteOffset, sigInput.byteOffset + sigInput.byteLength) as ArrayBuffer,
  );
  if (!valid) {
    return { ok: false, reason: 'IPNS V2 Ed25519 signature invalid', ipnsName };
  }

  // Decode CBOR `data` map (authoritative in V2 and required for V2-only records!)
  let cborMap: Record<string, unknown>;
  try {
    cborMap = decodeCborMap(cborData);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : 'malformed IPNS V2 CBOR data', ipnsName };
  }

  if (options?.requireSignedFields &&
      (!(cborMap.Value instanceof Uint8Array) || !(cborMap.Validity instanceof Uint8Array) ||
       cborMap.ValidityType !== 0 || !Number.isSafeInteger(cborMap.Sequence) || Number(cborMap.Sequence) < 0)) {
    return {ok: false, reason: 'missing or invalid signed IPNS value, sequence or end of life', ipnsName};
  }
  const cborVal = cborMap.Value;
  const effectiveValueBytes =
    cborVal instanceof Uint8Array
      ? cborVal
      : typeof cborVal === 'string'
        ? textEncoder.encode(cborVal)
        : valueBytes;
  if (!effectiveValueBytes) {
    return { ok: false, reason: 'missing Value in IPNS V2 record', ipnsName };
  }

  const cborSeq = typeof cborMap.Sequence === 'number' ? cborMap.Sequence : seq;
  const cborValidity = cborMap.Validity;
  const validity =
    cborValidity instanceof Uint8Array
      ? new TextDecoder().decode(cborValidity)
      : typeof cborValidity === 'string'
        ? cborValidity
        : validityBytes
          ? new TextDecoder().decode(validityBytes)
          : undefined;

  const value = new TextDecoder().decode(effectiveValueBytes);
  let embeddedBytes: Uint8Array | undefined;
  if (value.startsWith('/ipfs/bafkq')) {
    try {
      embeddedBytes = decodeIdentityCidV1(value.slice('/ipfs/'.length));
    } catch {
      return { ok: false, reason: 'malformed embedded identity-CIDv1 in IPNS value', ipnsName };
    }
  }

  return {
    ok: true,
    reason: 'ok',
    ipnsName,
    value,
    sequence: cborSeq,
    validity,
    embeddedBytes,
  };
}
