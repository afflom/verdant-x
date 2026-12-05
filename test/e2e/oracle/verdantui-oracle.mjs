// Generated from afflom/VerdantUI @ 592353eab432a8f4e0d1d6e824ee1fa78a078812 (Apache-2.0) by scripts/build-oracle.sh. Do not edit.
var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// ../afflom/verdantui/src/engine/studioGeneratorCatalog.ts
var BLAKE3_IV = new Uint32Array([
  1779033703,
  3144134277,
  1013904242,
  2773480762,
  1359893119,
  2600822924,
  528734635,
  1541459225
]);
var BLAKE3_MSG_PERM = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];
var CHUNK_START = 1;
var CHUNK_END = 2;
var PARENT = 4;
var ROOT = 8;
function rotr32(x, n) {
  return (x >>> n | x << 32 - n) >>> 0;
}
function g(state, a, b, c, d, mx, my) {
  state[a] = state[a] + state[b] + mx >>> 0;
  state[d] = rotr32(state[d] ^ state[a], 16);
  state[c] = state[c] + state[d] >>> 0;
  state[b] = rotr32(state[b] ^ state[c], 12);
  state[a] = state[a] + state[b] + my >>> 0;
  state[d] = rotr32(state[d] ^ state[a], 8);
  state[c] = state[c] + state[d] >>> 0;
  state[b] = rotr32(state[b] ^ state[c], 7);
}
function round(state, m) {
  g(state, 0, 4, 8, 12, m[0], m[1]);
  g(state, 1, 5, 9, 13, m[2], m[3]);
  g(state, 2, 6, 10, 14, m[4], m[5]);
  g(state, 3, 7, 11, 15, m[6], m[7]);
  g(state, 0, 5, 10, 15, m[8], m[9]);
  g(state, 1, 6, 11, 12, m[10], m[11]);
  g(state, 2, 7, 8, 13, m[12], m[13]);
  g(state, 3, 4, 9, 14, m[14], m[15]);
}
function compress(cv, blockWords, counter, blockLen, flags) {
  const state = new Uint32Array([
    cv[0],
    cv[1],
    cv[2],
    cv[3],
    cv[4],
    cv[5],
    cv[6],
    cv[7],
    BLAKE3_IV[0],
    BLAKE3_IV[1],
    BLAKE3_IV[2],
    BLAKE3_IV[3],
    Number(counter & 0xffffffffn),
    Number(counter >> 32n & 0xffffffffn),
    blockLen >>> 0,
    flags >>> 0
  ]);
  const m = new Uint32Array(blockWords);
  const next = new Uint32Array(16);
  for (let r = 0; r < 7; r++) {
    round(state, m);
    if (r < 6) {
      for (let i = 0; i < 16; i++) next[i] = m[BLAKE3_MSG_PERM[i]];
      m.set(next);
    }
  }
  for (let i = 0; i < 8; i++) {
    state[i] = (state[i] ^ state[i + 8]) >>> 0;
    state[i + 8] = (state[i + 8] ^ cv[i]) >>> 0;
  }
  return state;
}
function bytesToWords(block2) {
  const words2 = new Uint32Array(16);
  const view = new DataView(block2.buffer, block2.byteOffset, block2.byteLength);
  for (let i = 0; i < 16; i++) {
    words2[i] = view.getUint32(i * 4, true);
  }
  return words2;
}
function blake3Hex(input) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const cvStack = [];
  let chunkCounter = 0n;
  const parentCv = (left, right) => {
    const words2 = new Uint32Array(16);
    words2.set(left, 0);
    words2.set(right, 8);
    return compress(BLAKE3_IV, words2, 0n, 64, PARENT).subarray(0, 8);
  };
  let offset = 0;
  let lastChunkCv = new Uint32Array(BLAKE3_IV);
  let lastBlockWords = new Uint32Array(16);
  let lastBlockLen = 0;
  let lastFlags = CHUNK_START | CHUNK_END;
  const totalChunks = Math.max(1, Math.ceil(bytes.byteLength / 1024));
  for (let c = 0; c < totalChunks; c++) {
    const chunkEnd = Math.min(offset + 1024, bytes.byteLength);
    const chunk = bytes.subarray(offset, chunkEnd);
    offset = chunkEnd;
    let cv = new Uint32Array(BLAKE3_IV);
    const numBlocks = Math.max(1, Math.ceil(chunk.byteLength / 64));
    for (let b = 0; b < numBlocks; b++) {
      const start = b * 64;
      const end = Math.min(start + 64, chunk.byteLength);
      const padded = new Uint8Array(64);
      padded.set(chunk.subarray(start, end));
      const words2 = bytesToWords(padded);
      let flags = 0;
      if (b === 0) flags |= CHUNK_START;
      if (b === numBlocks - 1) flags |= CHUNK_END;
      if (c === totalChunks - 1 && b === numBlocks - 1) {
        lastChunkCv = cv;
        lastBlockWords = words2;
        lastBlockLen = end - start;
        lastFlags = flags;
      } else {
        cv = new Uint32Array(compress(cv, words2, chunkCounter, end - start, flags).subarray(0, 8));
      }
    }
    if (c < totalChunks - 1) {
      let newCv = cv;
      let total = chunkCounter + 1n;
      while ((total & 1n) === 0n) {
        const left = cvStack.pop();
        newCv = new Uint32Array(parentCv(left, newCv));
        total >>= 1n;
      }
      cvStack.push(newCv);
      chunkCounter += 1n;
    }
  }
  let outWords;
  if (cvStack.length === 0) {
    outWords = compress(lastChunkCv, lastBlockWords, chunkCounter, lastBlockLen, lastFlags | ROOT).subarray(0, 8);
  } else {
    let right = new Uint32Array(
      compress(lastChunkCv, lastBlockWords, chunkCounter, lastBlockLen, lastFlags).subarray(0, 8)
    );
    while (cvStack.length > 1) {
      const left2 = cvStack.pop();
      right = new Uint32Array(parentCv(left2, right));
    }
    const left = cvStack.pop();
    const words2 = new Uint32Array(16);
    words2.set(left, 0);
    words2.set(right, 8);
    outWords = compress(BLAKE3_IV, words2, 0n, 64, PARENT | ROOT).subarray(0, 8);
  }
  const outBytes = new Uint8Array(32);
  const view = new DataView(outBytes.buffer);
  for (let i = 0; i < 8; i++) view.setUint32(i * 4, outWords[i], true);
  return Array.from(outBytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
function blake3Digest(input) {
  return `blake3:${blake3Hex(input)}`;
}
function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  const entries = Object.entries(value).sort(
    ([a], [b]) => a < b ? -1 : a > b ? 1 : 0
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

// ../afflom/verdantui/src/engine/verdantOpenTransport.ts
var BASE32_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
var BASE32_LOOKUP = new Map(
  Array.from(BASE32_ALPHABET).map((ch, idx) => [ch, idx])
);
var MULTICODEC_RAW = 85;
function encodeVarint(n) {
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`refused: invalid unsigned varint ${n}`);
  }
  const out = [];
  let v = n;
  while (v >= 128) {
    out.push(v & 127 | 128);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return new Uint8Array(out);
}
function decodeVarint(bytes, offset) {
  let value = 0;
  let shift = 1;
  let pos = offset;
  while (pos < bytes.byteLength) {
    const b = bytes[pos++];
    value += (b & 127) * shift;
    if ((b & 128) === 0) {
      return { value, nextOffset: pos };
    }
    shift *= 128;
    if (shift > Number.MAX_SAFE_INTEGER) {
      throw new Error("refused: varint overflow");
    }
  }
  throw new Error("refused: truncated varint");
}
function base32EncodeLower(bytes) {
  let out = "";
  let bits = 0;
  let buffer = 0;
  for (let i = 0; i < bytes.byteLength; i++) {
    buffer = buffer << 8 | bytes[i];
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32_ALPHABET[buffer >>> bits & 31];
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[buffer << 5 - bits & 31];
  }
  return out;
}
function base32DecodeLower(str) {
  const out = [];
  let bits = 0;
  let buffer = 0;
  for (let i = 0; i < str.length; i++) {
    const val = BASE32_LOOKUP.get(str[i]);
    if (val === void 0) {
      throw new Error(`refused: invalid base32 character "${str[i]}"`);
    }
    buffer = buffer << 5 | val;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push(buffer >>> bits & 255);
    }
  }
  return new Uint8Array(out);
}
function concatBytes(parts) {
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  return out;
}
var MAX_GATEWAY_COOLDOWN_MS = 24 * 60 * 60 * 1e3;
var textEncoder = new TextEncoder();
var MULTICODEC_LIBP2P_KEY = 114;
var MULTIHASH_IDENTITY = 0;
function pbVarintField(fieldNumber, value) {
  const tag2 = encodeVarint(fieldNumber << 3 | 0);
  const v = typeof value === "bigint" ? encodeBigVarint(value) : encodeVarint(value);
  return concatBytes([tag2, v]);
}
function pbBytesField(fieldNumber, payload) {
  return concatBytes([encodeVarint(fieldNumber << 3 | 2), encodeVarint(payload.byteLength), payload]);
}
function encodeBigVarint(value) {
  if (value < 0n) throw new Error("refused: negative bigint varint");
  const out = [];
  let v = value;
  while (v >= 0x80n) {
    out.push(Number(v & 0x7fn | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
  return new Uint8Array(out);
}
function encodeCborBigUint(major, value) {
  const v = typeof value === "bigint" ? value : BigInt(value);
  if (v < 24n) return new Uint8Array([major << 5 | Number(v)]);
  if (v < 256n) return new Uint8Array([major << 5 | 24, Number(v)]);
  if (v < 65536n) {
    const b2 = new Uint8Array(3);
    b2[0] = major << 5 | 25;
    new DataView(b2.buffer).setUint16(1, Number(v), false);
    return b2;
  }
  if (v < 0x100000000n) {
    const b2 = new Uint8Array(5);
    b2[0] = major << 5 | 26;
    new DataView(b2.buffer).setUint32(1, Number(v), false);
    return b2;
  }
  const b = new Uint8Array(9);
  b[0] = major << 5 | 27;
  new DataView(b.buffer).setBigUint64(1, v, false);
  return b;
}
function encodeCborText(s) {
  const b = textEncoder.encode(s);
  return concatBytes([encodeCborBigUint(3, b.byteLength), b]);
}
function encodeCborBytes(b) {
  return concatBytes([encodeCborBigUint(2, b.byteLength), b]);
}
function encodeIdentityCidV1(bytes) {
  if (bytes.byteLength > 8192) {
    throw new Error(`refused: identity CID payload ${bytes.byteLength} exceeds 8192-byte limit`);
  }
  const cidBytes = concatBytes([
    new Uint8Array([1, MULTICODEC_RAW, MULTIHASH_IDENTITY]),
    encodeVarint(bytes.byteLength),
    bytes
  ]);
  return `b${base32EncodeLower(cidBytes)}`;
}
function decodeIdentityCidV1(cid) {
  const clean = cid.trim();
  if (!clean.startsWith("b")) throw new Error("refused: identity CID must be base32lower");
  const raw = base32DecodeLower(clean.slice(1));
  if (raw.byteLength < 4 || raw[0] !== 1 || raw[1] !== MULTICODEC_RAW || raw[2] !== MULTIHASH_IDENTITY) {
    throw new Error("refused: not a CIDv1 raw+identity CID");
  }
  const len = decodeVarint(raw, 3);
  const start = len.nextOffset;
  if (start + len.value !== raw.byteLength) {
    throw new Error("refused: identity CID length mismatch");
  }
  return raw.slice(start);
}
function base36DecodeLower(str) {
  const clean = str.toLowerCase();
  let val = 0n;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charCodeAt(i);
    let digit = -1;
    if (ch >= 48 && ch <= 57) digit = ch - 48;
    else if (ch >= 97 && ch <= 122) digit = ch - 87;
    if (digit < 0 || digit >= 36) throw new Error("refused: invalid base36 character");
    val = val * 36n + BigInt(digit);
  }
  const hex2 = val === 0n ? "00" : val.toString(16);
  const padded = hex2.length % 2 === 1 ? `0${hex2}` : hex2;
  const out = new Uint8Array(padded.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(padded.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
function base36EncodeLower(bytes) {
  let val = 0n;
  for (let i = 0; i < bytes.length; i++) {
    val = val << 8n | BigInt(bytes[i]);
  }
  return val.toString(36);
}
function deriveEd25519IpnsName(rawPublicKey32, encoding = "base36") {
  if (rawPublicKey32.byteLength !== 32) {
    throw new Error("refused: Ed25519 raw public key must be 32 bytes");
  }
  const pbPub = concatBytes([pbVarintField(1, 1), pbBytesField(2, rawPublicKey32)]);
  const cidBytes = concatBytes([
    new Uint8Array([1, MULTICODEC_LIBP2P_KEY, MULTIHASH_IDENTITY]),
    encodeVarint(pbPub.byteLength),
    pbPub
  ]);
  return encoding === "base36" ? `k${base36EncodeLower(cidBytes)}` : `b${base32EncodeLower(cidBytes)}`;
}
function extractEd25519PubKeyFromIpnsName(ipnsName) {
  const clean = ipnsName.trim();
  let raw;
  if (clean.startsWith("k")) {
    raw = base36DecodeLower(clean.slice(1));
  } else if (clean.startsWith("b")) {
    raw = base32DecodeLower(clean.slice(1));
  } else {
    throw new Error("refused: IPNS CIDv1 name must start with k (base36) or b (base32lower)");
  }
  if (raw.byteLength < 40 || raw[0] !== 1 || raw[1] !== MULTICODEC_LIBP2P_KEY || raw[2] !== MULTIHASH_IDENTITY) {
    throw new Error("refused: IPNS name is not an Ed25519 identity libp2p-key CIDv1");
  }
  const len = decodeVarint(raw, 3);
  const pb = raw.subarray(len.nextOffset, len.nextOffset + len.value);
  if (pb.byteLength !== 36 || pb[0] !== 8 || pb[1] !== 1 || pb[2] !== 18 || pb[3] !== 32) {
    throw new Error("refused: unexpected libp2p Ed25519 PublicKey protobuf layout");
  }
  return pb.slice(4, 36);
}
async function createEd25519IpnsKeypair() {
  const subtle2 = globalThis.crypto?.subtle;
  if (!subtle2) throw new Error("refused: WebCrypto SubtleCrypto unavailable");
  const kp = await subtle2.generateKey("Ed25519", true, ["sign", "verify"]);
  const rawPub = new Uint8Array(await subtle2.exportKey("raw", kp.publicKey));
  const publicKeyJwk = await subtle2.exportKey("jwk", kp.publicKey);
  const privateKeyJwk = await subtle2.exportKey("jwk", kp.privateKey);
  return {
    schema: "verdant/ipns-ed25519-key/1",
    ipnsName: deriveEd25519IpnsName(rawPub),
    publicKeyJwk,
    privateKeyJwk
  };
}
async function createSignedIpnsV2Record(opts) {
  const subtle2 = globalThis.crypto?.subtle;
  if (!subtle2) throw new Error("refused: WebCrypto SubtleCrypto unavailable");
  const key = await subtle2.importKey("jwk", opts.privateKeyJwk, "Ed25519", false, ["sign"]);
  const now = opts.nowMs ?? Date.now();
  const validityIso = new Date(now + (opts.validityMs ?? 24 * 36e5)).toISOString().replace("Z", "000000Z");
  const valueBuf = textEncoder.encode(opts.value);
  const validityBuf = textEncoder.encode(validityIso);
  const seq = BigInt(opts.sequence);
  const ttlNs = BigInt(Math.max(1e3, opts.ttlMs ?? 3e5)) * 1000000n;
  const cborData = concatBytes([
    encodeCborBigUint(5, 5),
    encodeCborText("TTL"),
    encodeCborBigUint(0, ttlNs),
    encodeCborText("Value"),
    encodeCborBytes(valueBuf),
    encodeCborText("Sequence"),
    encodeCborBigUint(0, seq),
    encodeCborText("Validity"),
    encodeCborBytes(validityBuf),
    encodeCborText("ValidityType"),
    encodeCborBigUint(0, 0)
  ]);
  const sigInput = concatBytes([textEncoder.encode("ipns-signature:"), cborData]);
  const sigBuf = new Uint8Array(
    await subtle2.sign(
      "Ed25519",
      key,
      sigInput.buffer.slice(sigInput.byteOffset, sigInput.byteOffset + sigInput.byteLength)
    )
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
    pbBytesField(9, cborData)
  ]);
}
function decodeCborMap(bytes) {
  let pos = 0;
  const readLen = (additional) => {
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
  const readVal = () => {
    const hdr = bytes[pos++];
    const major = hdr >>> 5;
    const info = hdr & 31;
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
      const arr = [];
      for (let i = 0; i < len; i++) arr.push(readVal());
      return arr;
    }
    if (major === 5) {
      const len = readLen(info);
      const obj = {};
      for (let i = 0; i < len; i++) {
        const k = String(readVal());
        obj[k] = readVal();
      }
      return obj;
    }
    throw new Error(`refused: unsupported CBOR major type ${major}`);
  };
  const parsed = readVal();
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("refused: IPNS V2 CBOR data must be a map");
  }
  return parsed;
}
async function verifyAndDecodeIpnsV2Record(ipnsName, recordBytes, options) {
  const subtle2 = globalThis.crypto?.subtle;
  if (!subtle2) return { ok: false, reason: "WebCrypto unavailable", ipnsName };
  let rawPub;
  try {
    rawPub = extractEd25519PubKeyFromIpnsName(ipnsName);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : "invalid IPNS name", ipnsName };
  }
  let pos = 0;
  let valueBytes = null;
  let validityBytes = null;
  let seq = 0;
  let sigV2 = null;
  let cborData = null;
  try {
    while (pos < recordBytes.byteLength) {
      const tag2 = decodeVarint(recordBytes, pos);
      pos = tag2.nextOffset;
      const fieldNum = tag2.value >>> 3;
      const wireType = tag2.value & 7;
      if (wireType === 0) {
        let val = 0n;
        let shift = 0n;
        while (pos < recordBytes.byteLength) {
          const b = recordBytes[pos++];
          val |= BigInt(b & 127) << shift;
          if ((b & 128) === 0) break;
          shift += 7n;
        }
        if (fieldNum === 5) seq = Number(val);
      } else if (wireType === 2) {
        const len = decodeVarint(recordBytes, pos);
        pos = len.nextOffset;
        if (pos + len.value > recordBytes.byteLength) {
          return { ok: false, reason: "truncated protobuf field", ipnsName };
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
    return { ok: false, reason: "malformed IPNS protobuf", ipnsName };
  }
  if (!sigV2 || !cborData) {
    return { ok: false, reason: "missing required IPNS V2 fields (signatureV2, data)", ipnsName };
  }
  const pubKey = await subtle2.importKey(
    "raw",
    rawPub.buffer.slice(rawPub.byteOffset, rawPub.byteOffset + rawPub.byteLength),
    "Ed25519",
    false,
    ["verify"]
  );
  const sigInput = concatBytes([textEncoder.encode("ipns-signature:"), cborData]);
  const valid = await subtle2.verify(
    "Ed25519",
    pubKey,
    sigV2.buffer.slice(sigV2.byteOffset, sigV2.byteOffset + sigV2.byteLength),
    sigInput.buffer.slice(sigInput.byteOffset, sigInput.byteOffset + sigInput.byteLength)
  );
  if (!valid) {
    return { ok: false, reason: "IPNS V2 Ed25519 signature invalid", ipnsName };
  }
  let cborMap;
  try {
    cborMap = decodeCborMap(cborData);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : "malformed IPNS V2 CBOR data", ipnsName };
  }
  if (options?.requireSignedFields && (!(cborMap.Value instanceof Uint8Array) || !(cborMap.Validity instanceof Uint8Array) || cborMap.ValidityType !== 0 || !Number.isSafeInteger(cborMap.Sequence) || Number(cborMap.Sequence) < 0)) {
    return { ok: false, reason: "missing or invalid signed IPNS value, sequence or end of life", ipnsName };
  }
  const cborVal = cborMap.Value;
  const effectiveValueBytes = cborVal instanceof Uint8Array ? cborVal : typeof cborVal === "string" ? textEncoder.encode(cborVal) : valueBytes;
  if (!effectiveValueBytes) {
    return { ok: false, reason: "missing Value in IPNS V2 record", ipnsName };
  }
  const cborSeq = typeof cborMap.Sequence === "number" ? cborMap.Sequence : seq;
  const cborValidity = cborMap.Validity;
  const validity = cborValidity instanceof Uint8Array ? new TextDecoder().decode(cborValidity) : typeof cborValidity === "string" ? cborValidity : validityBytes ? new TextDecoder().decode(validityBytes) : void 0;
  const value = new TextDecoder().decode(effectiveValueBytes);
  let embeddedBytes;
  if (value.startsWith("/ipfs/bafkq")) {
    try {
      embeddedBytes = decodeIdentityCidV1(value.slice("/ipfs/".length));
    } catch {
      return { ok: false, reason: "malformed embedded identity-CIDv1 in IPNS value", ipnsName };
    }
  }
  return {
    ok: true,
    reason: "ok",
    ipnsName,
    value,
    sequence: cborSeq,
    validity,
    embeddedBytes
  };
}

// ../afflom/verdantui/src/engine/verdantHelperOnboarding.ts
var HELPER_INVITE_SCHEMA = "verdant/helper-invite/1";
var HELPER_JOIN_REQUEST_SCHEMA = "verdant/helper-join-request/1";
var HELPER_AUTHORIZATION_SCHEMA = "verdant/helper-authorization/1";
var VALID_AGENT_SCOPES = /* @__PURE__ */ new Set([
  "chat",
  "propose-branch",
  "read-custody"
]);
var IPNS_NAME_RE = /^k51[a-z0-9]{40,80}$/;
var te = new TextEncoder();
function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
function hexToBytes(hex2) {
  const clean = hex2.trim();
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    throw new Error("Invalid hex signature");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
function toBase64Url(str) {
  const bytes = te.encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function randomId(prefix) {
  const rand = new Uint8Array(8);
  globalThis.crypto.getRandomValues(rand);
  return `${prefix}-${bytesToHex(rand)}`;
}
async function signDigestP256(privateKeyJwk, digest) {
  const subtle2 = globalThis.crypto?.subtle;
  if (!subtle2) throw new Error("WebCrypto SubtleCrypto unavailable");
  const key = await subtle2.importKey(
    "jwk",
    privateKeyJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  const sigBuf = await subtle2.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    te.encode(digest)
  );
  return bytesToHex(new Uint8Array(sigBuf));
}
async function verifyDigestP256(publicKeyJwk, digest, signatureHex) {
  const subtle2 = globalThis.crypto?.subtle;
  if (!subtle2 || !publicKeyJwk) return false;
  try {
    const key = await subtle2.importKey(
      "jwk",
      publicKeyJwk,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    );
    const sig = hexToBytes(signatureHex);
    const sigArr = new Uint8Array(sig.byteLength);
    sigArr.set(sig);
    return await subtle2.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      sigArr,
      te.encode(digest)
    );
  } catch {
    return false;
  }
}
function normalizeScopes(scopes) {
  const cleaned = (scopes ?? []).filter((s) => VALID_AGENT_SCOPES.has(s));
  return cleaned.length > 0 ? [...new Set(cleaned)] : ["chat", "propose-branch"];
}
async function createHelperInviteLink(params) {
  if (!params.ownerIdentity.privateKeyJwk) {
    throw new Error("Owner signing key unavailable");
  }
  if (!IPNS_NAME_RE.test(params.ownerIpnsMailbox)) {
    throw new Error("Owner IPNS mailbox must be a valid k51... name");
  }
  const joinDropKp = await createEd25519IpnsKeypair();
  const nowMs = Date.now();
  const issuedAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + (params.ttlMs ?? 24 * 60 * 60 * 1e3)).toISOString();
  const inviteId = randomId("hinv");
  const label = params.label.trim() || "Helper Agent";
  const scopes = normalizeScopes(params.scopes);
  const releaseSourceUrl = params.releaseSourceUrl.trim();
  const unsigned = {
    schema: HELPER_INVITE_SCHEMA,
    inviteId,
    ownerPrismId: params.ownerIdentity.prismId,
    ownerIpnsMailbox: params.ownerIpnsMailbox,
    ownerPublicKeyJwk: params.ownerIdentity.publicKeyJwk,
    ...params.ownerHpkePublicKey ? { ownerHpkePublicKey: params.ownerHpkePublicKey } : {},
    label,
    scopes,
    releaseSourceUrl,
    ...params.expectedMcpSha256 ? { expectedMcpSha256: params.expectedMcpSha256 } : {},
    joinDropIpnsName: joinDropKp.ipnsName,
    issuedAt,
    expiresAt
  };
  const digest = blake3Digest(canonicalJson(unsigned));
  const signatureHex = await signDigestP256(params.ownerIdentity.privateKeyJwk, digest);
  const card = { ...unsigned, digest, signatureHex };
  const payload = {
    card,
    joinDropKey: {
      ipnsName: joinDropKp.ipnsName,
      publicKeyJwk: joinDropKp.publicKeyJwk,
      privateKeyJwk: joinDropKp.privateKeyJwk
    }
  };
  const cleanBase = params.baseUrl.split("#")[0];
  const url = `${cleanBase}#helper-invite=${toBase64Url(JSON.stringify(payload))}`;
  const record = {
    inviteId,
    label,
    scopes,
    joinDropIpnsName: joinDropKp.ipnsName,
    releaseSourceUrl,
    issuedAt,
    expiresAt,
    status: "pending"
  };
  return { url, payload, record };
}
async function verifyHelperJoinRequest(params) {
  const req = params.request;
  if (!req || req.schema !== HELPER_JOIN_REQUEST_SCHEMA) {
    return { ok: false, reason: "ERR_INVALID_JOIN_SCHEMA" };
  }
  if (params.revokedPrismIds.has(req.helperPrismId)) {
    return { ok: false, reason: `ERR_HELPER_REVOKED: ${req.helperPrismId} is revoked and cannot join` };
  }
  if (!IPNS_NAME_RE.test(req.helperIpnsMailbox) || !req.helperHpkePublicKey) {
    return { ok: false, reason: "ERR_INVALID_HELPER_KEYS" };
  }
  if (params.activeInvite) {
    if (params.activeInvite.inviteId !== req.inviteId) {
      return { ok: false, reason: "ERR_INVITE_ID_MISMATCH" };
    }
    if (params.activeInvite.status !== "pending") {
      return { ok: false, reason: `ERR_INVITE_NOT_PENDING: invite status is ${params.activeInvite.status}` };
    }
    const expMs = Date.parse(params.activeInvite.expiresAt);
    if (!Number.isFinite(expMs) || expMs <= (params.nowMs ?? Date.now())) {
      return { ok: false, reason: "ERR_INVITE_EXPIRED" };
    }
  }
  const unsigned = {
    schema: req.schema,
    requestId: req.requestId,
    inviteId: req.inviteId,
    ownerPrismId: req.ownerPrismId,
    helperPrismId: req.helperPrismId,
    helperIpnsMailbox: req.helperIpnsMailbox,
    helperPublicKeyJwk: req.helperPublicKeyJwk,
    helperHpkePublicKey: req.helperHpkePublicKey,
    label: req.label,
    scopes: req.scopes,
    submittedAt: req.submittedAt
  };
  const expectedDigest = blake3Digest(canonicalJson(unsigned));
  if (expectedDigest !== req.digest) {
    return { ok: false, reason: "ERR_JOIN_DIGEST_MISMATCH" };
  }
  const validSig = await verifyDigestP256(req.helperPublicKeyJwk, req.digest, req.signatureHex);
  if (!validSig) {
    return { ok: false, reason: "ERR_JOIN_SIGNATURE_INVALID" };
  }
  return { ok: true };
}
async function createSignedHelperAuthorization(params) {
  if (!params.ownerIdentity.privateKeyJwk) {
    throw new Error("Owner signing key unavailable");
  }
  if (params.revokedPrismIds.has(params.joinRequest.helperPrismId)) {
    throw new Error(`ERR_HELPER_REVOKED: cannot authorize revoked helper ${params.joinRequest.helperPrismId}`);
  }
  const unsigned = {
    schema: HELPER_AUTHORIZATION_SCHEMA,
    grantId: randomId("hauth"),
    inviteId: params.joinRequest.inviteId,
    ownerPrismId: params.ownerIdentity.prismId,
    ownerPublicKeyJwk: params.ownerIdentity.publicKeyJwk,
    helperPrismId: params.joinRequest.helperPrismId,
    helperIpnsMailbox: params.joinRequest.helperIpnsMailbox,
    helperPublicKeyJwk: params.joinRequest.helperPublicKeyJwk,
    helperHpkePublicKey: params.joinRequest.helperHpkePublicKey,
    label: params.joinRequest.label,
    scopes: normalizeScopes(params.scopes ?? params.joinRequest.scopes),
    issuedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  const digest = blake3Digest(canonicalJson(unsigned));
  const signatureHex = await signDigestP256(params.ownerIdentity.privateKeyJwk, digest);
  return { ...unsigned, digest, signatureHex };
}

// ../afflom/verdantui/src/generated/studio/history-envelope.mjs
var IV = new Uint32Array([1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225]);
var PERM = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];
var CHUNK_START2 = 1;
var CHUNK_END2 = 2;
var PARENT2 = 4;
var ROOT2 = 8;
function compress2(cv, m, counter, len, flags) {
  const v = new Uint32Array(16);
  v.set(cv);
  v.set(IV.subarray(0, 4), 8);
  v[12] = counter >>> 0;
  v[13] = Math.floor(counter / 4294967296) >>> 0;
  v[14] = len;
  v[15] = flags;
  const rot = (x, n) => x >>> n | x << 32 - n;
  const g2 = (a, b, c, d, x, y) => {
    v[a] = v[a] + v[b] + x >>> 0;
    v[d] = rot(v[d] ^ v[a], 16);
    v[c] = v[c] + v[d] >>> 0;
    v[b] = rot(v[b] ^ v[c], 12);
    v[a] = v[a] + v[b] + y >>> 0;
    v[d] = rot(v[d] ^ v[a], 8);
    v[c] = v[c] + v[d] >>> 0;
    v[b] = rot(v[b] ^ v[c], 7);
  };
  let w = Uint32Array.from(m);
  for (let r = 0; r < 7; r++) {
    g2(0, 4, 8, 12, w[0], w[1]);
    g2(1, 5, 9, 13, w[2], w[3]);
    g2(2, 6, 10, 14, w[4], w[5]);
    g2(3, 7, 11, 15, w[6], w[7]);
    g2(0, 5, 10, 15, w[8], w[9]);
    g2(1, 6, 11, 12, w[10], w[11]);
    g2(2, 7, 8, 13, w[12], w[13]);
    g2(3, 4, 9, 14, w[14], w[15]);
    w = Uint32Array.from(PERM, (i) => w[i]);
  }
  for (let i = 0; i < 8; i++) {
    v[i] ^= v[i + 8];
    v[i + 8] ^= cv[i];
  }
  return v;
}
var words = (b, o) => {
  const w = new Uint32Array(16);
  for (let i = 0; i < 64 && o + i < b.length; i++) w[i >> 2] |= b[o + i] << 8 * (i & 3);
  return w;
};
function blake3(bytes) {
  const stack = [];
  const chunks = Math.max(1, Math.ceil(bytes.length / 1024));
  let out;
  for (let c = 0; c < chunks; c++) {
    const start = c * 1024, end = Math.min(start + 1024, bytes.length), blocks = Math.max(1, Math.ceil((end - start) / 64));
    let cv = IV;
    for (let b = 0; b < blocks; b++) {
      const o2 = start + b * 64, len = Math.min(64, end - o2);
      let flags = (b === 0 ? CHUNK_START2 : 0) | (b === blocks - 1 ? CHUNK_END2 : 0);
      if (c === chunks - 1 && b === blocks - 1 && stack.length === 0) flags |= ROOT2;
      cv = compress2(cv, words(bytes, o2), c, len, flags).slice(0, 8);
    }
    if (c === chunks - 1) {
      out = cv;
      break;
    }
    let total = c + 1;
    while ((total & 1) === 0) {
      const left = stack.pop();
      const m = new Uint32Array(16);
      m.set(left);
      m.set(cv, 8);
      cv = compress2(IV, m, 0, 64, PARENT2).slice(0, 8);
      total >>= 1;
    }
    stack.push(cv);
  }
  while (stack.length) {
    const left = stack.pop();
    const m = new Uint32Array(16);
    m.set(left);
    m.set(out, 8);
    out = compress2(IV, m, 0, 64, PARENT2 | (stack.length === 0 ? ROOT2 : 0)).slice(0, 8);
  }
  const o = new Uint8Array(32);
  for (let i = 0; i < 32; i++) o[i] = out[i >> 2] >>> 8 * (i & 3) & 255;
  return Array.from(o, (x) => x.toString(16).padStart(2, "0")).join("");
}
var cls = (u) => u >= 97 && u <= 122 ? 1 : u >= 65 && u <= 90 ? 2 : u >= 48 && u <= 57 ? 3 : 0;
function ambiguous(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a.charCodeAt(i), y = b.charCodeAt(i);
    if (x !== y) return !(cls(x) && cls(x) === cls(y));
  }
  return false;
}
function keyOrderConflict(value) {
  if (value === null || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const x of value) {
      const c = keyOrderConflict(x);
      if (c) return c;
    }
    return null;
  }
  const keys2 = Object.keys(value);
  for (let i = 0; i < keys2.length; i++) for (let j = i + 1; j < keys2.length; j++) if (ambiguous(keys2[i], keys2[j])) return [keys2[i], keys2[j]];
  for (const k of keys2) {
    const c = keyOrderConflict(value[k]);
    if (c) return c;
  }
  return null;
}
var units = (a, b) => a < b ? -1 : a > b ? 1 : 0;
function jcs(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(jcs).join(",") + "]";
  return "{" + Object.keys(value).sort(units).map((k) => JSON.stringify(k) + ":" + jcs(value[k])).join(",") + "}";
}
var te2 = new TextEncoder();

// ../afflom/verdantui/src/engine/verdantEnvelopeV2.ts
var teEnv = new TextEncoder();
function blake3JcsDigest(value) {
  return `blake3:${blake3(teEnv.encode(jcs(value)))}`;
}
var ENVELOPE_V2_SCHEMA = "verdant/envelope/2";
var HEX32_RE = /^[0-9a-f]{32}$/;
var VALID_DELIVERY_CLASSES = /* @__PURE__ */ new Set(["ephemeral", "persistent"]);
var VALID_PAYLOAD_KINDS = /* @__PURE__ */ new Set([
  "mls-ciphertext",
  "thread-event",
  "jsep-offer",
  "jsep-answer",
  "catalog-pin",
  "ack",
  "reject"
]);
function bytesToHex2(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}
function hexToBytes2(hex2) {
  const clean = hex2.trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(clean) || clean.length % 2 !== 0) {
    throw new Error("invalid hex");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
function envelopeKeyThumbprint(jwk) {
  if (!jwk?.x || !jwk?.y) return "";
  return `${jwk.x}.${jwk.y}`;
}
function generateReplayNonceHex() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToHex2(bytes);
}
async function createSignedEnvelopeV2(identity, params) {
  const subtle2 = globalThis.crypto?.subtle;
  if (!subtle2) {
    throw new Error("refused: SubtleCrypto unavailable for envelope signing");
  }
  const dest = params.destinationKeyId.trim();
  if (!dest) {
    throw new Error("refused: destinationKeyId is required");
  }
  const nonceHex = (params.nonceHex ?? generateReplayNonceHex()).toLowerCase();
  if (!HEX32_RE.test(nonceHex)) {
    throw new Error("refused: nonceHex must be 16 bytes (32 lowercase hex chars)");
  }
  const now = Date.now();
  const issuedAt = new Date(now).toISOString();
  const expiresAt = typeof params.ttlMs === "number" && params.ttlMs > 0 ? new Date(now + params.ttlMs).toISOString() : void 0;
  const unsigned = {
    schema: ENVELOPE_V2_SCHEMA,
    deliveryClass: params.deliveryClass,
    payloadKind: params.payloadKind,
    senderPrismId: identity.prismId,
    destinationKeyId: dest,
    nonceHex,
    ...params.inReplyTo?.trim() ? { inReplyTo: params.inReplyTo.trim() } : {},
    issuedAt,
    ...expiresAt ? { expiresAt } : {},
    payload: params.payload
  };
  const digest = blake3JcsDigest(unsigned);
  const id = `env-${digest.slice(7, 19)}`;
  const privateKey = await subtle2.importKey(
    "jwk",
    identity.privateKeyJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  const sig = new Uint8Array(
    await subtle2.sign(
      { name: "ECDSA", hash: "SHA-256" },
      privateKey,
      new TextEncoder().encode(digest)
    )
  );
  return {
    ...unsigned,
    id,
    digest,
    signatures: {
      p256Hex: bytesToHex2(sig),
      ...params.mlDsa65Hex ? { mlDsa65Hex: params.mlDsa65Hex } : {}
    },
    publicKeyJwk: identity.publicKeyJwk
  };
}
async function verifyEnvelopeV2(raw, ctx = {}) {
  if (!raw || typeof raw !== "object") {
    return { ok: false, code: "ERR_BAD_SCHEMA", reason: "envelope must be an object" };
  }
  const obj = raw;
  if (obj.schema !== ENVELOPE_V2_SCHEMA || typeof obj.id !== "string" || !VALID_DELIVERY_CLASSES.has(String(obj.deliveryClass ?? "")) || !VALID_PAYLOAD_KINDS.has(String(obj.payloadKind ?? "")) || typeof obj.senderPrismId !== "string" || !obj.senderPrismId.startsWith("prism:") || typeof obj.destinationKeyId !== "string" || !obj.destinationKeyId.trim() || typeof obj.nonceHex !== "string" || !HEX32_RE.test(obj.nonceHex) || typeof obj.issuedAt !== "string" || !obj.payload || typeof obj.payload !== "object" || typeof obj.digest !== "string" || !obj.signatures || typeof obj.signatures !== "object" || !obj.publicKeyJwk || typeof obj.publicKeyJwk !== "object") {
    return { ok: false, code: "ERR_BAD_SCHEMA", reason: "missing or invalid envelope v2 fields" };
  }
  const env = raw;
  const now = ctx.nowMs ?? Date.now();
  if (env.expiresAt) {
    const expMs = Date.parse(env.expiresAt);
    if (!Number.isFinite(expMs) || expMs < now) {
      return { ok: false, code: "ERR_EXPIRED", reason: `envelope expired at ${env.expiresAt}` };
    }
  } else if (env.deliveryClass === "ephemeral") {
    const issuedMs = Date.parse(env.issuedAt);
    const maxAge = ctx.maxEphemeralAgeMs ?? 15 * 6e4;
    if (!Number.isFinite(issuedMs) || now - issuedMs > maxAge) {
      return { ok: false, code: "ERR_EXPIRED", reason: "ephemeral envelope exceeded max age" };
    }
  }
  if (ctx.allowedMembers && !ctx.allowedMembers.has(env.senderPrismId)) {
    return {
      ok: false,
      code: "ERR_NON_MEMBER",
      reason: `sender ${env.senderPrismId} is not an authorized member`
    };
  }
  const thumb = envelopeKeyThumbprint(env.publicKeyJwk);
  if (!thumb) {
    return { ok: false, code: "ERR_UNKNOWN_KEY", reason: "envelope missing P-256 public key coordinates" };
  }
  if (ctx.knownKeyThumbprints) {
    const pinned = ctx.knownKeyThumbprints.get(env.senderPrismId);
    if (pinned && pinned !== thumb) {
      return {
        ok: false,
        code: "ERR_UNKNOWN_KEY",
        reason: `public key mismatch for ${env.senderPrismId}`
      };
    }
    if (!pinned && ctx.requireKnownKey) {
      return {
        ok: false,
        code: "ERR_UNKNOWN_KEY",
        reason: `unknown signing key for ${env.senderPrismId}`
      };
    }
  }
  const replayKey = `${env.senderPrismId}:${env.nonceHex}`;
  if (ctx.seenNonces?.has(replayKey)) {
    return { ok: false, code: "ERR_STALE_NONCE", reason: `replayed nonce ${env.nonceHex}` };
  }
  const unsigned = {
    schema: ENVELOPE_V2_SCHEMA,
    deliveryClass: env.deliveryClass,
    payloadKind: env.payloadKind,
    senderPrismId: env.senderPrismId,
    destinationKeyId: env.destinationKeyId,
    nonceHex: env.nonceHex,
    ...env.inReplyTo !== void 0 ? { inReplyTo: env.inReplyTo } : {},
    issuedAt: env.issuedAt,
    ...env.expiresAt !== void 0 ? { expiresAt: env.expiresAt } : {},
    payload: env.payload
  };
  const conflict = keyOrderConflict(unsigned);
  if (conflict) {
    return {
      ok: false,
      code: "ERR_KEY_ORDER",
      reason: `locale-ambiguous JSON key pair (${conflict[0]}, ${conflict[1]}) refused before hashing`
    };
  }
  const expectedDigest = blake3JcsDigest(unsigned);
  const expectedId = `env-${expectedDigest.slice(7, 19)}`;
  if (env.digest !== expectedDigest || env.id !== expectedId) {
    return { ok: false, code: "ERR_DIGEST_MISMATCH", reason: "canonical BLAKE3 digest mismatch" };
  }
  const subtle2 = globalThis.crypto?.subtle;
  if (!subtle2) {
    return { ok: false, code: "ERR_BAD_SIGNATURE", reason: "SubtleCrypto unavailable" };
  }
  try {
    const key = await subtle2.importKey(
      "jwk",
      { kty: "EC", crv: "P-256", x: env.publicKeyJwk.x, y: env.publicKeyJwk.y, ext: true },
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    );
    const sigBytes = hexToBytes2(env.signatures.p256Hex);
    const sigBuf = sigBytes.buffer.slice(sigBytes.byteOffset, sigBytes.byteOffset + sigBytes.byteLength);
    const valid = await subtle2.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      sigBuf,
      new TextEncoder().encode(env.digest)
    );
    if (!valid) {
      return { ok: false, code: "ERR_BAD_SIGNATURE", reason: "ECDSA P-256 signature verification failed" };
    }
  } catch {
    return { ok: false, code: "ERR_BAD_SIGNATURE", reason: "malformed ECDSA P-256 signature" };
  }
  ctx.seenNonces?.add(replayKey);
  return { ok: true, envelope: env, keyThumbprint: thumb };
}

// ../afflom/verdantui/src/generated/studio/push-engine.mjs
var push_engine_exports = {};
__export(push_engine_exports, {
  HPKE_INFO: () => HPKE_INFO,
  LIVENESS: () => LIVENESS,
  MANIFEST_DEPTH: () => MANIFEST_DEPTH,
  MAX_PLAINTEXT: () => MAX_PLAINTEXT,
  RECORD_SIZE: () => RECORD_SIZE,
  TransferRefusal: () => TransferRefusal,
  b64u: () => b64u,
  chachaOpen: () => chachaOpen,
  chachaSeal: () => chachaSeal,
  cidOf: () => cidOf,
  concat: () => concat,
  decryptPush: () => decryptPush,
  encryptPush: () => encryptPush,
  equal: () => equal,
  expand: () => expand,
  extract: () => extract,
  hex: () => hex,
  hmac: () => hmac,
  i2osp: () => i2osp,
  listen: () => listen,
  openOffer: () => openOffer,
  p256Private: () => p256Private,
  receiveFile: () => receiveFile,
  sealOffer: () => sealOffer,
  setupReceiver: () => setupReceiver,
  setupSender: () => setupSender,
  sha256: () => sha256,
  unb64u: () => unb64u,
  unhex: () => unhex,
  utf8: () => utf8,
  vapidCheck: () => vapidCheck,
  vapidHeader: () => vapidHeader,
  x25519: () => x25519,
  x25519Generate: () => x25519Generate,
  x25519Private: () => x25519Private,
  x25519Public: () => x25519Public,
  x25519PublicOf: () => x25519PublicOf
});
var enc = new TextEncoder();
var utf8 = (s) => enc.encode(s);
var concat = (...xs) => {
  const o = new Uint8Array(xs.reduce((n, x) => n + x.length, 0));
  let i = 0;
  for (const x of xs) {
    o.set(x, i);
    i += x.length;
  }
  return o;
};
var i2osp = (n, w) => {
  const o = new Uint8Array(w);
  for (let i = w - 1; i >= 0; i--) {
    o[i] = n & 255;
    n = Math.floor(n / 256);
  }
  return o;
};
var hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
var unhex = (s) => Uint8Array.from(s.match(/../g) || [], (x) => parseInt(x, 16));
var b64u = (b) => {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
var unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - s.length % 4) % 4)), (c) => c.charCodeAt(0));
var equal = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
var subtle = globalThis.crypto.subtle;
var hmac = async (key, data) => new Uint8Array(await subtle.sign("HMAC", await subtle.importKey("raw", key.length ? key : new Uint8Array(32), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), data));
var extract = (salt, ikm) => hmac(salt.length ? salt : new Uint8Array(32), ikm);
var expand = async (prk, info, length) => {
  let t = new Uint8Array(0), o = new Uint8Array(0);
  for (let i = 1; o.length < length; i++) {
    t = await hmac(prk, concat(t, info, Uint8Array.of(i)));
    o = concat(o, t);
  }
  return o.slice(0, length);
};
var sha256 = async (data) => new Uint8Array(await subtle.digest("SHA-256", data));
var rotl = (v, n) => v << n | v >>> 32 - n;
var quarter = (s, a, b, c, d) => {
  s[a] = s[a] + s[b] >>> 0;
  s[d] = rotl(s[d] ^ s[a], 16) >>> 0;
  s[c] = s[c] + s[d] >>> 0;
  s[b] = rotl(s[b] ^ s[c], 12) >>> 0;
  s[a] = s[a] + s[b] >>> 0;
  s[d] = rotl(s[d] ^ s[a], 8) >>> 0;
  s[c] = s[c] + s[d] >>> 0;
  s[b] = rotl(s[b] ^ s[c], 7) >>> 0;
};
var block = (key, counter, nonce) => {
  const kv = new DataView(key.buffer, key.byteOffset, 32), nv = new DataView(nonce.buffer, nonce.byteOffset, 12);
  const st = [1634760805, 857760878, 2036477234, 1797285236, ...Array.from({ length: 8 }, (_, i) => kv.getUint32(4 * i, true)), counter >>> 0, ...Array.from({ length: 3 }, (_, i) => nv.getUint32(4 * i, true))];
  const w = st.slice();
  for (let i = 0; i < 10; i++) {
    quarter(w, 0, 4, 8, 12);
    quarter(w, 1, 5, 9, 13);
    quarter(w, 2, 6, 10, 14);
    quarter(w, 3, 7, 11, 15);
    quarter(w, 0, 5, 10, 15);
    quarter(w, 1, 6, 11, 12);
    quarter(w, 2, 7, 8, 13);
    quarter(w, 3, 4, 9, 14);
  }
  const out = new Uint8Array(64), ov = new DataView(out.buffer);
  for (let i = 0; i < 16; i++) ov.setUint32(4 * i, w[i] + st[i] >>> 0, true);
  return out;
};
var chacha20 = (key, counter, nonce, data) => {
  const out = new Uint8Array(data.length);
  for (let j = 0; j < data.length; j += 64) {
    const k = block(key, counter + j / 64, nonce);
    for (let i = j; i < Math.min(j + 64, data.length); i++) out[i] = data[i] ^ k[i - j];
  }
  return out;
};
var le = (b) => {
  let n = 0n;
  for (let i = b.length - 1; i >= 0; i--) n = n << 8n | BigInt(b[i]);
  return n;
};
var poly1305 = (key, msg) => {
  const r = le(key.slice(0, 16)) & 0x0ffffffc0ffffffc0ffffffc0fffffffn, s = le(key.slice(16, 32)), p = (1n << 130n) - 5n;
  let acc = 0n;
  for (let i = 0; i < msg.length; i += 16) {
    const c = msg.slice(i, i + 16);
    acc = (acc + le(c) + (1n << BigInt(8 * c.length))) * r % p;
  }
  acc = acc + s & (1n << 128n) - 1n;
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    out[i] = Number(acc & 255n);
    acc >>= 8n;
  }
  return out;
};
var pad16 = (n) => new Uint8Array((16 - n % 16) % 16);
var tag = (key, nonce, aad, ct) => poly1305(block(key, 0, nonce).slice(0, 32), concat(aad, pad16(aad.length), ct, pad16(ct.length), i2osp(aad.length, 8).reverse(), i2osp(ct.length, 8).reverse()));
var chachaSeal = (key, nonce, aad, pt) => {
  const ct = chacha20(key, 1, nonce, pt);
  return concat(ct, tag(key, nonce, aad, ct));
};
var chachaOpen = (key, nonce, aad, sealed) => {
  const ct = sealed.slice(0, -16);
  if (!equal(tag(key, nonce, aad, ct), sealed.slice(-16))) throw new Error("ERR_AEAD: the ChaCha20-Poly1305 tag does not verify");
  return chacha20(key, 1, nonce, ct);
};
var PKCS8_X25519 = unhex("302e020100300506032b656e04220420");
var x25519Private = (d) => subtle.importKey("pkcs8", concat(PKCS8_X25519, d), { name: "X25519" }, true, ["deriveBits"]);
var x25519Public = (x) => subtle.importKey("raw", x, { name: "X25519" }, true, []);
var x25519PublicOf = async (sk) => unb64u((await subtle.exportKey("jwk", sk)).x);
var x25519 = async (sk, pkRaw) => new Uint8Array(await subtle.deriveBits({ name: "X25519", public: await x25519Public(pkRaw) }, sk, 256));
var x25519Generate = async () => {
  const k = await subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]);
  return { sk: k.privateKey, pk: new Uint8Array(await subtle.exportKey("raw", k.publicKey)) };
};
var HPKE_INFO = "verdant/push-subscription/1";
var KEM = concat(utf8("KEM"), i2osp(32, 2));
var SUITE = concat(utf8("HPKE"), i2osp(32, 2), i2osp(1, 2), i2osp(3, 2));
var labeledExtract = (id, salt, label, ikm) => extract(salt, concat(utf8("HPKE-v1"), id, utf8(label), ikm));
var labeledExpand = (id, prk, label, info, n) => expand(prk, concat(i2osp(n, 2), utf8("HPKE-v1"), id, utf8(label), info), n);
var sharedSecret = async (dh, kemContext) => labeledExpand(KEM, await labeledExtract(KEM, new Uint8Array(0), "eae_prk", dh), "shared_secret", kemContext, 32);
var schedule = async (ss, info) => {
  const ctx = concat(Uint8Array.of(0), await labeledExtract(SUITE, new Uint8Array(0), "psk_id_hash", new Uint8Array(0)), await labeledExtract(SUITE, new Uint8Array(0), "info_hash", info));
  const secret = await labeledExtract(SUITE, ss, "secret", new Uint8Array(0));
  return { key: await labeledExpand(SUITE, secret, "key", ctx, 32), baseNonce: await labeledExpand(SUITE, secret, "base_nonce", ctx, 12) };
};
var nonceAt = (base, seq) => {
  const n = base.slice();
  const s = i2osp(seq, 12);
  for (let i = 0; i < 12; i++) n[i] ^= s[i];
  return n;
};
var setupSender = async (pkR, info, ephemeral) => {
  const e = ephemeral || await x25519Generate();
  const ctx = await schedule(await sharedSecret(await x25519(e.sk, pkR), concat(e.pk, pkR)), info);
  return { enc: e.pk, seal: (seq, aad, pt) => chachaSeal(ctx.key, nonceAt(ctx.baseNonce, seq), aad, pt) };
};
var setupReceiver = async (skR, enc2, info) => {
  const ctx = await schedule(await sharedSecret(await x25519(skR, enc2), concat(enc2, await x25519PublicOf(skR))), info);
  return { open: (seq, aad, ct) => chachaOpen(ctx.key, nonceAt(ctx.baseNonce, seq), aad, ct) };
};
var sealOffer = async (pkR, offer) => {
  const s = await setupSender(pkR, utf8(HPKE_INFO));
  return { enc: s.enc, ct: s.seal(0, new Uint8Array(0), offer) };
};
var openOffer = async (skR, enc2, ct) => (await setupReceiver(skR, enc2, utf8(HPKE_INFO))).open(0, new Uint8Array(0), ct);
var RECORD_SIZE = 4096;
var MAX_PLAINTEXT = 3993;
var p256Public = (raw) => subtle.importKey("raw", raw, { name: "ECDH", namedCurve: "P-256" }, true, []);
var p256Secret = async (sk, pkRaw) => new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: await p256Public(pkRaw) }, sk, 256));
var p256Private = (jwk) => subtle.importKey("jwk", { ...jwk, key_ops: void 0, ext: true }, { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
var keys = async (secret, auth, uaPub, asPub, salt) => {
  const ikm = await expand(await extract(auth, secret), concat(utf8("WebPush: info\0"), uaPub, asPub), 32);
  const prk = await extract(salt, ikm);
  return { cek: await expand(prk, utf8("Content-Encoding: aes128gcm\0"), 16), nonce: await expand(prk, utf8("Content-Encoding: nonce\0"), 12) };
};
var gcm = async (k, mode, data) => new Uint8Array(await subtle[mode]({ name: "AES-GCM", iv: k.nonce }, await subtle.importKey("raw", k.cek, "AES-GCM", false, [mode]), data));
var encryptPush = async (uaPub, auth, plaintext, sender, salt) => {
  if (plaintext.length > MAX_PLAINTEXT) throw new Error("ERR_SPLIT: over 3993 B of plaintext, so the entry goes as CID-addressed chunks");
  const as = sender || await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]).then(async (k2) => ({ sk: k2.privateKey, pk: new Uint8Array(await subtle.exportKey("raw", k2.publicKey)) }));
  const s = salt || globalThis.crypto.getRandomValues(new Uint8Array(16));
  const k = await keys(await p256Secret(as.sk, uaPub), auth, uaPub, as.pk, s);
  return concat(s, i2osp(RECORD_SIZE, 4), Uint8Array.of(as.pk.length), as.pk, await gcm(k, "encrypt", concat(plaintext, Uint8Array.of(2))));
};
var decryptPush = async (ua, auth, body) => {
  const salt = body.slice(0, 16), idlen = body[20], asPub = body.slice(21, 21 + idlen);
  const p = await gcm(await keys(await p256Secret(ua.sk, asPub), auth, ua.pk, asPub, salt), "decrypt", body.slice(21 + idlen));
  let i = p.length - 1;
  while (i >= 0 && p[i] === 0) i--;
  if (p[i] !== 2) throw new Error("ERR_BAD_DELIMITER: the plaintext does not end with padding delimiter 2");
  return p.slice(0, i);
};
var json64 = (o) => b64u(utf8(JSON.stringify(o)));
var vapidHeader = async (sk, pkRaw, endpoint, subject, now) => {
  const t = json64({ typ: "JWT", alg: "ES256" }) + "." + json64({ aud: new URL(endpoint).origin, exp: now + 43200, sub: subject });
  const sig = new Uint8Array(await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, sk, utf8(t)));
  return `vapid t=${t}.${b64u(sig)}, k=${b64u(pkRaw)}`;
};
var vapidCheck = async (header, endpoint, boundKey, now) => {
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
  if (!m) throw new Error("ERR_BAD_VAPID: no vapid t= and k= parameters");
  if (m[4] !== boundKey) throw new Error("ERR_VAPID_MISMATCH: the sender key is not the key the channel is restricted to");
  const claims = JSON.parse(new TextDecoder().decode(unb64u(m[2])));
  if (claims.aud !== new URL(endpoint).origin) throw new Error("ERR_VAPID_AUDIENCE: aud is not the origin of the push resource");
  if (!(claims.exp > now && claims.exp <= now + 86400)) throw new Error("ERR_VAPID_EXPIRY: exp is past or more than 24 hours ahead");
  const pk = await subtle.importKey("raw", unb64u(m[4]), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  if (!await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pk, unb64u(m[3]), utf8(m[1] + "." + m[2]))) throw new Error("ERR_BAD_SIGNATURE: the VAPID JWT signature does not verify");
  return claims;
};
var B32 = "abcdefghijklmnopqrstuvwxyz234567";
var base32 = (b) => {
  let bits = 0, v = 0, o = "";
  for (const x of b) {
    v = v << 8 | x;
    bits += 8;
    while (bits >= 5) {
      o += B32[v >>> bits - 5 & 31];
      bits -= 5;
    }
  }
  if (bits) o += B32[v << 5 - bits & 31];
  return o;
};
var cidOf = async (bytes) => "b" + base32(concat(Uint8Array.of(1, 85, 18, 32), await sha256(bytes)));
var LIVENESS = { pingMs: 45e3, pongMs: 1e4, silenceMs: 6e4, ageMs: 6e5, jitterMs: 6e4 };
var listen = (opts) => {
  const L = { ...LIVENESS, ...opts.liveness || {} }, state = opts.state, seen = /* @__PURE__ */ new Set();
  let ws = null, timers = [], last = 0, opened = 0, waitingPong = false, stopped = false;
  const clear = () => {
    timers.forEach(clearTimeout);
    timers.forEach(clearInterval);
    timers = [];
  };
  const probe = (why) => {
    clear();
    if (opts.onProbe) opts.onProbe(why);
    try {
      ws && ws.close();
    } catch (e) {
    }
    ws = null;
    if (!stopped) timers.push(setTimeout(open, 0));
  };
  const open = () => {
    ws = opts.connect(opts.url || "wss://push.services.mozilla.com/");
    opened = Date.now();
    last = opened;
    waitingPong = false;
    ws.onopen = () => ws.send(JSON.stringify({ messageType: "hello", use_webpush: true, uaid: state.uaid || "", channelIDs: Object.values(state.channels).map((c) => c.id), broadcasts: {} }));
    ws.onclose = () => {
      if (ws) probe("closed");
    };
    ws.onmessage = async (m) => {
      last = Date.now();
      const text = typeof m.data === "string" ? m.data : new TextDecoder().decode(m.data);
      if (text === "{}") {
        waitingPong = false;
        return;
      }
      const j = JSON.parse(text);
      if (j.messageType === "hello") {
        if (state.uaid && j.uaid !== state.uaid) state.channels = {};
        state.uaid = j.uaid;
        if (opts.onHello) opts.onHello(j);
        return;
      }
      if (j.messageType !== "notification") return;
      ws.send(JSON.stringify({ messageType: "ack", updates: [{ channelID: j.channelID, version: j.version, code: 100 }] }));
      const ch = Object.values(state.channels).find((c) => c.id === j.channelID);
      if (!ch) return;
      const block2 = await decryptPush(ch.ua, ch.auth, unb64u(j.data));
      const cid = await cidOf(block2);
      const duplicate = seen.has(cid);
      seen.add(cid);
      if (opts.onBlock) await opts.onBlock({ cid, block: block2, duplicate, channel: ch.id });
    };
    const cap = L.ageMs - L.jitterMs + Math.floor(Math.random() * 2 * L.jitterMs);
    timers.push(setInterval(() => {
      const now = Date.now();
      if (waitingPong) return probe("pong-missed");
      if (now - last > L.silenceMs) return probe("silence");
      if (now - opened > cap) return probe("age");
      waitingPong = true;
      ws.send("{}");
      timers.push(setTimeout(() => {
        if (waitingPong) probe("pong-missed");
      }, L.pongMs));
    }, L.pingMs));
  };
  open();
  return { stop: () => {
    stopped = true;
    clear();
    try {
      ws && ws.close();
    } catch (e) {
    }
    ws = null;
  } };
};
var MANIFEST_DEPTH = 3;
var TransferRefusal = class extends Error {
  constructor(code, why) {
    super("refused " + code + ": " + why);
    this.code = code;
  }
};
var isManifest = (b) => {
  try {
    const m = JSON.parse(new TextDecoder().decode(b));
    return m && m.schema === "verdant/file-manifest/1" && Array.isArray(m.chunks) ? m : null;
  } catch {
    return null;
  }
};
async function gunzip(bytes) {
  try {
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  } catch {
    throw new TransferRefusal("ERR_BAD_ENCODING", "the gzip bytes do not decode (RFC 1952)");
  }
}
async function assemble(m, inboxBlock, depth) {
  const parts = [];
  for (const [i, c] of m.chunks.entries()) {
    const b = await inboxBlock(c);
    if (!b) throw new TransferRefusal("ERR_MISSING_CHUNK", "chunk " + i + " of " + m.chunks.length + " at manifest level " + depth + ", " + c + ", is not in the push inbox");
    if (await cidOf(b) !== c) throw new TransferRefusal("ERR_CID_MISMATCH", "chunk " + i + " at manifest level " + depth + " does not hash to " + c);
    parts.push(b);
  }
  const file = concat(...parts);
  const whole = m.fileCid ?? m.cid;
  if (await cidOf(file) !== whole) throw new TransferRefusal("ERR_CID_MISMATCH", "the bytes of manifest level " + depth + " do not hash to its " + (m.fileCid !== void 0 ? "fileCid" : "cid"));
  if (file.length !== m.size || hex(await sha256(file)) !== m.sha256) throw new TransferRefusal("ERR_SHA256_MISMATCH", "the bytes of manifest level " + depth + " do not match its size and sha256");
  if (m.wrapsManifest) {
    if (depth >= MANIFEST_DEPTH) throw new TransferRefusal("ERR_MANIFEST_DEPTH", "a manifest wraps manifests more than " + MANIFEST_DEPTH + " levels deep");
    const inner = isManifest(file);
    if (!inner) throw new TransferRefusal("ERR_BAD_BLOCK", "manifest level " + depth + " wraps bytes that are no verdant/file-manifest/1");
    return assemble(inner, inboxBlock, depth + 1);
  }
  if (m.contentEncoding !== void 0) {
    if (m.contentEncoding !== "gzip") throw new TransferRefusal("ERR_BAD_ENCODING", m.contentEncoding + " is no content encoding of the push inbox, which is gzip");
    const plain = await gunzip(file);
    if (plain.length !== m.uncompressedSize || hex(await sha256(plain)) !== m.uncompressedSha256) throw new TransferRefusal("ERR_SHA256_MISMATCH", "the decoded bytes do not match uncompressedSize and uncompressedSha256");
    return plain;
  }
  return file;
}
async function receiveFile(cid, inboxBlock) {
  const block2 = await inboxBlock(cid);
  if (!block2) throw new TransferRefusal("ERR_MISSING_SOURCE", cid + " names no block of the push inbox");
  if (await cidOf(block2) !== cid) throw new TransferRefusal("ERR_CID_MISMATCH", "the block does not hash to " + cid);
  const m = isManifest(block2);
  return m ? assemble(m, inboxBlock, 1) : block2;
}

// ../afflom/verdantui/src/engine/verdantEncryptedChat.ts
var ENCRYPTED_CHAT_SCHEMA = "verdant/encrypted-chat/1";
var HPKE_SUITE_ID = "DHKEM(X25519,HKDF-SHA256)/HKDF-SHA256/ChaCha20Poly1305";
var te3 = new TextEncoder();
var td = new TextDecoder();
async function sealChatPayload(params) {
  const entries = Object.entries(params.recipientHpkeKeys).filter(
    ([id, pk]) => id.startsWith("prism:") && typeof pk === "string" && pk.length > 0
  );
  if (entries.length === 0) {
    throw new Error("refused ERR_NO_RECIPIENT_KEYS: at least one recipient HPKE public key is required");
  }
  const plaintext = te3.encode(JSON.stringify(params.innerPayload));
  const recipients = {};
  for (const [prismId, pkB64u] of entries) {
    const pkBytes = unb64u(pkB64u);
    const { enc: enc2, ct } = await sealOffer(pkBytes, plaintext);
    recipients[prismId] = {
      enc: b64u(enc2),
      ct: b64u(ct)
    };
  }
  return {
    type: ENCRYPTED_CHAT_SCHEMA,
    schema: ENCRYPTED_CHAT_SCHEMA,
    suite: HPKE_SUITE_ID,
    threadId: params.threadId,
    senderPrismId: params.senderPrismId,
    at: params.at ?? (/* @__PURE__ */ new Date()).toISOString(),
    recipients
  };
}
async function openChatPayload(params) {
  if (!params.sealed || params.sealed.schema !== ENCRYPTED_CHAT_SCHEMA || !params.sealed.recipients) {
    return null;
  }
  const matchId = params.recipientPrismIds.find(
    (id) => Object.prototype.hasOwnProperty.call(params.sealed.recipients, id)
  );
  if (!matchId) return null;
  const box = params.sealed.recipients[matchId];
  if (!box?.enc || !box?.ct || !params.hpkePrivateJwk?.d) return null;
  const sk = await x25519Private(unb64u(params.hpkePrivateJwk.d));
  const pt = await openOffer(sk, unb64u(box.enc), unb64u(box.ct));
  return JSON.parse(td.decode(pt));
}
export {
  HELPER_AUTHORIZATION_SCHEMA,
  HELPER_JOIN_REQUEST_SCHEMA,
  push_engine_exports as PushEngine,
  blake3,
  createEd25519IpnsKeypair,
  createHelperInviteLink,
  createSignedEnvelopeV2,
  createSignedHelperAuthorization,
  createSignedIpnsV2Record,
  encodeIdentityCidV1,
  jcs,
  openChatPayload,
  sealChatPayload,
  verifyAndDecodeIpnsV2Record,
  verifyEnvelopeV2,
  verifyHelperJoinRequest
};
