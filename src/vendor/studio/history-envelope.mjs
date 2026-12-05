// Envelope verification (Studio.Mailbox.History): the digest of a verdant/envelope/2 is blake3 (the BLAKE3 specification,
// O'Connor, Aumasson, Neves and Wilcox-O'Hearn, 2020; 32-byte output) of the canonical JSON of the envelope without id,
// digest, signatures and publicKeyJwk. Canonical JSON here is RFC 8785 (JCS): object members sorted by the UTF-16 code
// units of their names (section 3.2.3), values serialized as ECMAScript JSON.stringify does (sections 3.2.2 and 3.2.4).
// Its P-256 ECDSA signature signatures.p256Hex (FIPS 186-5) under publicKeyJwk (RFC 7517) covers the digest string. A thread
// event inside it (payload.relayPayload.event) has its own digest, of the event without id, digest, signatureHex and
// publicKeyJwk, and its signatureHex covers the canonical JSON of the event with that digest restored.
// VerdantUI 43a9e61 sorts names with String.localeCompare, whose order depends on the locale, so a name pair that a locale
// may order apart from JCS makes the digest locale-dependent; such an envelope is refused with ERR_KEY_ORDER, not hashed.
const IV = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
const PERM = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];
const CHUNK_START = 1, CHUNK_END = 2, PARENT = 4, ROOT = 8;
function compress(cv, m, counter, len, flags) {
  const v = new Uint32Array(16); v.set(cv); v.set(IV.subarray(0, 4), 8);
  v[12] = counter >>> 0; v[13] = Math.floor(counter / 0x100000000) >>> 0; v[14] = len; v[15] = flags;
  const rot = (x, n) => (x >>> n) | (x << (32 - n));
  const g = (a, b, c, d, x, y) => {
    v[a] = (v[a] + v[b] + x) >>> 0; v[d] = rot(v[d] ^ v[a], 16); v[c] = (v[c] + v[d]) >>> 0; v[b] = rot(v[b] ^ v[c], 12);
    v[a] = (v[a] + v[b] + y) >>> 0; v[d] = rot(v[d] ^ v[a], 8); v[c] = (v[c] + v[d]) >>> 0; v[b] = rot(v[b] ^ v[c], 7);
  };
  let w = Uint32Array.from(m);
  for (let r = 0; r < 7; r++) {
    g(0, 4, 8, 12, w[0], w[1]); g(1, 5, 9, 13, w[2], w[3]); g(2, 6, 10, 14, w[4], w[5]); g(3, 7, 11, 15, w[6], w[7]);
    g(0, 5, 10, 15, w[8], w[9]); g(1, 6, 11, 12, w[10], w[11]); g(2, 7, 8, 13, w[12], w[13]); g(3, 4, 9, 14, w[14], w[15]);
    w = Uint32Array.from(PERM, (i) => w[i]);
  }
  for (let i = 0; i < 8; i++) { v[i] ^= v[i + 8]; v[i + 8] ^= cv[i]; }
  return v;
}
const words = (b, o) => { const w = new Uint32Array(16); for (let i = 0; i < 64 && o + i < b.length; i++) w[i >> 2] |= b[o + i] << (8 * (i & 3)); return w; };
export function blake3(bytes) {
  const stack = []; const chunks = Math.max(1, Math.ceil(bytes.length / 1024));
  let out;
  for (let c = 0; c < chunks; c++) {
    const start = c * 1024, end = Math.min(start + 1024, bytes.length), blocks = Math.max(1, Math.ceil((end - start) / 64));
    let cv = IV;
    for (let b = 0; b < blocks; b++) {
      const o = start + b * 64, len = Math.min(64, end - o);
      let flags = (b === 0 ? CHUNK_START : 0) | (b === blocks - 1 ? CHUNK_END : 0);
      if (c === chunks - 1 && b === blocks - 1 && stack.length === 0) flags |= ROOT;
      cv = compress(cv, words(bytes, o), c, len, flags).slice(0, 8);
    }
    if (c === chunks - 1) { out = cv; break; }
    let total = c + 1;
    while ((total & 1) === 0) { const left = stack.pop(); const m = new Uint32Array(16); m.set(left); m.set(cv, 8); cv = compress(IV, m, 0, 64, PARENT).slice(0, 8); total >>= 1; }
    stack.push(cv);
  }
  while (stack.length) { const left = stack.pop(); const m = new Uint32Array(16); m.set(left); m.set(out, 8); out = compress(IV, m, 0, 64, PARENT | (stack.length === 0 ? ROOT : 0)).slice(0, 8); }
  const o = new Uint8Array(32); for (let i = 0; i < 32; i++) o[i] = (out[i >> 2] >>> (8 * (i & 3))) & 255;
  return Array.from(o, (x) => x.toString(16).padStart(2, '0')).join('');
}
// Two names are ordered alike by every locale and by JCS when, at their first differing code unit, both units are lower
// case ASCII letters, both upper case, or both digits, or when one name is a prefix of the other. Any other pair, such as
// "B" and "a" or "_x" and "a", may be ordered differently by String.localeCompare, so it is a conflict.
const cls = (u) => (u >= 97 && u <= 122 ? 1 : u >= 65 && u <= 90 ? 2 : u >= 48 && u <= 57 ? 3 : 0);
function ambiguous(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) { const x = a.charCodeAt(i), y = b.charCodeAt(i); if (x !== y) return !(cls(x) && cls(x) === cls(y)); }
  return false;
}
export function keyOrderConflict(value) {
  if (value === null || typeof value !== 'object') return null;
  if (Array.isArray(value)) { for (const x of value) { const c = keyOrderConflict(x); if (c) return c; } return null; }
  const keys = Object.keys(value);
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) if (ambiguous(keys[i], keys[j])) return [keys[i], keys[j]];
  for (const k of keys) { const c = keyOrderConflict(value[k]); if (c) return c; }
  return null;
}
const units = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
export function jcs(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(jcs).join(',') + ']';
  return '{' + Object.keys(value).sort(units).map((k) => JSON.stringify(k) + ':' + jcs(value[k])).join(',') + '}';
}
const te = new TextEncoder();
const unhex = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16));
async function p256(jwk, sigHex, message) {
  try {
    const key = await globalThis.crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await globalThis.crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, unhex(sigHex), te.encode(message));
  } catch { return false; }
}
export async function verifyEnvelope(bytes) {
  const envelope = JSON.parse(new TextDecoder().decode(bytes));
  const { id, digest, signatures, publicKeyJwk, ...unsigned } = envelope;
  const conflict = keyOrderConflict(unsigned);
  if (conflict) return { envelope, code: 'ERR_KEY_ORDER', conflict };
  const computed = 'blake3:' + blake3(te.encode(jcs(unsigned)));
  let signatureOk = !!(signatures && publicKeyJwk) && computed === digest && (await p256(publicKeyJwk, signatures.p256Hex, computed));
  const event = envelope.payload && envelope.payload.relayPayload && envelope.payload.relayPayload.event;
  if (signatureOk && event) {
    const { id: eid, digest: ed, signatureHex, publicKeyJwk: ek, ...eu } = event;
    const ec = 'blake3:' + blake3(te.encode(jcs(eu)));
    if (ec !== ed) return { envelope, digest: computed, code: 'ERR_PREV_MISMATCH', why: 'event digest' };
    signatureOk = !!ek && (await p256(ek, signatureHex, jcs({ ...eu, digest: ec })));
  }
  return { envelope, digest: computed, signatureOk };
}
