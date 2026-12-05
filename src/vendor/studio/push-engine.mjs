// Bytes: base64url (RFC 4648 section 5), hex, UTF-8, concatenation and big-endian integers.
const enc = new TextEncoder();
export const utf8 = (s) => enc.encode(s);
export const concat = (...xs) => { const o = new Uint8Array(xs.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of xs) { o.set(x, i); i += x.length; } return o; };
export const i2osp = (n, w) => { const o = new Uint8Array(w); for (let i = w - 1; i >= 0; i--) { o[i] = n & 255; n = Math.floor(n / 256); } return o; };
export const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
export const unhex = (s) => Uint8Array.from(s.match(/../g) || [], (x) => parseInt(x, 16));
export const b64u = (b) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
export const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
export const equal = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const subtle = globalThis.crypto.subtle;
// HMAC-SHA-256 and HKDF (RFC 5869 section 2).
export const hmac = async (key, data) => new Uint8Array(await subtle.sign('HMAC', await subtle.importKey('raw', key.length ? key : new Uint8Array(32), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']), data));
export const extract = (salt, ikm) => hmac(salt.length ? salt : new Uint8Array(32), ikm);
export const expand = async (prk, info, length) => { let t = new Uint8Array(0), o = new Uint8Array(0); for (let i = 1; o.length < length; i++) { t = await hmac(prk, concat(t, info, Uint8Array.of(i))); o = concat(o, t); } return o.slice(0, length); };
export const sha256 = async (data) => new Uint8Array(await subtle.digest('SHA-256', data));
// ChaCha20 and Poly1305 as an AEAD (RFC 8439 sections 2.3, 2.4, 2.5 and 2.8).
const rotl = (v, n) => (v << n) | (v >>> (32 - n));
const quarter = (s, a, b, c, d) => { s[a] = (s[a] + s[b]) >>> 0; s[d] = rotl(s[d] ^ s[a], 16) >>> 0; s[c] = (s[c] + s[d]) >>> 0; s[b] = rotl(s[b] ^ s[c], 12) >>> 0; s[a] = (s[a] + s[b]) >>> 0; s[d] = rotl(s[d] ^ s[a], 8) >>> 0; s[c] = (s[c] + s[d]) >>> 0; s[b] = rotl(s[b] ^ s[c], 7) >>> 0; };
const block = (key, counter, nonce) => {
  const kv = new DataView(key.buffer, key.byteOffset, 32), nv = new DataView(nonce.buffer, nonce.byteOffset, 12);
  const st = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574, ...Array.from({ length: 8 }, (_, i) => kv.getUint32(4 * i, true)), counter >>> 0, ...Array.from({ length: 3 }, (_, i) => nv.getUint32(4 * i, true))];
  const w = st.slice();
  for (let i = 0; i < 10; i++) { quarter(w, 0, 4, 8, 12); quarter(w, 1, 5, 9, 13); quarter(w, 2, 6, 10, 14); quarter(w, 3, 7, 11, 15); quarter(w, 0, 5, 10, 15); quarter(w, 1, 6, 11, 12); quarter(w, 2, 7, 8, 13); quarter(w, 3, 4, 9, 14); }
  const out = new Uint8Array(64), ov = new DataView(out.buffer);
  for (let i = 0; i < 16; i++) ov.setUint32(4 * i, (w[i] + st[i]) >>> 0, true);
  return out;
};
const chacha20 = (key, counter, nonce, data) => { const out = new Uint8Array(data.length); for (let j = 0; j < data.length; j += 64) { const k = block(key, counter + j / 64, nonce); for (let i = j; i < Math.min(j + 64, data.length); i++) out[i] = data[i] ^ k[i - j]; } return out; };
const le = (b) => { let n = 0n; for (let i = b.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(b[i]); return n; };
const poly1305 = (key, msg) => {
  const r = le(key.slice(0, 16)) & 0x0ffffffc0ffffffc0ffffffc0fffffffn, s = le(key.slice(16, 32)), p = (1n << 130n) - 5n;
  let acc = 0n;
  for (let i = 0; i < msg.length; i += 16) { const c = msg.slice(i, i + 16); acc = ((acc + le(c) + (1n << BigInt(8 * c.length))) * r) % p; }
  acc = (acc + s) & ((1n << 128n) - 1n);
  const out = new Uint8Array(16); for (let i = 0; i < 16; i++) { out[i] = Number(acc & 255n); acc >>= 8n; } return out;
};
const pad16 = (n) => new Uint8Array((16 - (n % 16)) % 16);
const tag = (key, nonce, aad, ct) => poly1305(block(key, 0, nonce).slice(0, 32), concat(aad, pad16(aad.length), ct, pad16(ct.length), i2osp(aad.length, 8).reverse(), i2osp(ct.length, 8).reverse()));
export const chachaSeal = (key, nonce, aad, pt) => { const ct = chacha20(key, 1, nonce, pt); return concat(ct, tag(key, nonce, aad, ct)); };
export const chachaOpen = (key, nonce, aad, sealed) => { const ct = sealed.slice(0, -16); if (!equal(tag(key, nonce, aad, ct), sealed.slice(-16))) throw new Error('ERR_AEAD: the ChaCha20-Poly1305 tag does not verify'); return chacha20(key, 1, nonce, ct); };
// X25519 (RFC 7748 section 5) through WebCrypto; a raw private key enters as PKCS #8.
const PKCS8_X25519 = unhex('302e020100300506032b656e04220420');
export const x25519Private = (d) => subtle.importKey('pkcs8', concat(PKCS8_X25519, d), { name: 'X25519' }, true, ['deriveBits']);
export const x25519Public = (x) => subtle.importKey('raw', x, { name: 'X25519' }, true, []);
export const x25519PublicOf = async (sk) => unb64u((await subtle.exportKey('jwk', sk)).x);
export const x25519 = async (sk, pkRaw) => new Uint8Array(await subtle.deriveBits({ name: 'X25519', public: await x25519Public(pkRaw) }, sk, 256));
export const x25519Generate = async () => { const k = await subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']); return { sk: k.privateKey, pk: new Uint8Array(await subtle.exportKey('raw', k.publicKey)) }; };
// HPKE base mode (RFC 9180 sections 4, 5.1 and 5.2) with DHKEM(X25519, HKDF-SHA256) 0x0020, HKDF-SHA256 0x0001 and
// ChaCha20Poly1305 0x0003, the suite Studio.Push seals subscription offers with, info verdant/push-subscription/1.
export const HPKE_INFO = 'verdant/push-subscription/1';
const KEM = concat(utf8('KEM'), i2osp(0x20, 2)), SUITE = concat(utf8('HPKE'), i2osp(0x20, 2), i2osp(1, 2), i2osp(3, 2));
const labeledExtract = (id, salt, label, ikm) => extract(salt, concat(utf8('HPKE-v1'), id, utf8(label), ikm));
const labeledExpand = (id, prk, label, info, n) => expand(prk, concat(i2osp(n, 2), utf8('HPKE-v1'), id, utf8(label), info), n);
const sharedSecret = async (dh, kemContext) => labeledExpand(KEM, await labeledExtract(KEM, new Uint8Array(0), 'eae_prk', dh), 'shared_secret', kemContext, 32);
const schedule = async (ss, info) => {
  const ctx = concat(Uint8Array.of(0), await labeledExtract(SUITE, new Uint8Array(0), 'psk_id_hash', new Uint8Array(0)), await labeledExtract(SUITE, new Uint8Array(0), 'info_hash', info));
  const secret = await labeledExtract(SUITE, ss, 'secret', new Uint8Array(0));
  return { key: await labeledExpand(SUITE, secret, 'key', ctx, 32), baseNonce: await labeledExpand(SUITE, secret, 'base_nonce', ctx, 12) };
};
const nonceAt = (base, seq) => { const n = base.slice(); const s = i2osp(seq, 12); for (let i = 0; i < 12; i++) n[i] ^= s[i]; return n; };
export const setupSender = async (pkR, info, ephemeral) => {
  const e = ephemeral || await x25519Generate();
  const ctx = await schedule(await sharedSecret(await x25519(e.sk, pkR), concat(e.pk, pkR)), info);
  return { enc: e.pk, seal: (seq, aad, pt) => chachaSeal(ctx.key, nonceAt(ctx.baseNonce, seq), aad, pt) };
};
export const setupReceiver = async (skR, enc, info) => {
  const ctx = await schedule(await sharedSecret(await x25519(skR, enc), concat(enc, await x25519PublicOf(skR))), info);
  return { open: (seq, aad, ct) => chachaOpen(ctx.key, nonceAt(ctx.baseNonce, seq), aad, ct) };
};
export const sealOffer = async (pkR, offer) => { const s = await setupSender(pkR, utf8(HPKE_INFO)); return { enc: s.enc, ct: s.seal(0, new Uint8Array(0), offer) }; };
export const openOffer = async (skR, enc, ct) => (await setupReceiver(skR, enc, utf8(HPKE_INFO))).open(0, new Uint8Array(0), ct);
// Web Push message encryption (RFC 8291 sections 3 and 4) in one aes128gcm record (RFC 8188 section 2): rs 4096,
// keyid the 65 B sender public key, at most 3993 B of plaintext, padding delimiter 2.
export const RECORD_SIZE = 4096, MAX_PLAINTEXT = 3993;
const p256Public = (raw) => subtle.importKey('raw', raw, { name: 'ECDH', namedCurve: 'P-256' }, true, []);
const p256Secret = async (sk, pkRaw) => new Uint8Array(await subtle.deriveBits({ name: 'ECDH', public: await p256Public(pkRaw) }, sk, 256));
export const p256Private = (jwk) => subtle.importKey('jwk', { ...jwk, key_ops: undefined, ext: true }, { name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
const keys = async (secret, auth, uaPub, asPub, salt) => {
  const ikm = await expand(await extract(auth, secret), concat(utf8('WebPush: info\0'), uaPub, asPub), 32);
  const prk = await extract(salt, ikm);
  return { cek: await expand(prk, utf8('Content-Encoding: aes128gcm\0'), 16), nonce: await expand(prk, utf8('Content-Encoding: nonce\0'), 12) };
};
const gcm = async (k, mode, data) => new Uint8Array(await subtle[mode]({ name: 'AES-GCM', iv: k.nonce }, await subtle.importKey('raw', k.cek, 'AES-GCM', false, [mode]), data));
export const encryptPush = async (uaPub, auth, plaintext, sender, salt) => {
  if (plaintext.length > MAX_PLAINTEXT) throw new Error('ERR_SPLIT: over 3993 B of plaintext, so the entry goes as CID-addressed chunks');
  const as = sender || await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']).then(async (k) => ({ sk: k.privateKey, pk: new Uint8Array(await subtle.exportKey('raw', k.publicKey)) }));
  const s = salt || globalThis.crypto.getRandomValues(new Uint8Array(16));
  const k = await keys(await p256Secret(as.sk, uaPub), auth, uaPub, as.pk, s);
  return concat(s, i2osp(RECORD_SIZE, 4), Uint8Array.of(as.pk.length), as.pk, await gcm(k, 'encrypt', concat(plaintext, Uint8Array.of(2))));
};
export const decryptPush = async (ua, auth, body) => {
  const salt = body.slice(0, 16), idlen = body[20], asPub = body.slice(21, 21 + idlen);
  const p = await gcm(await keys(await p256Secret(ua.sk, asPub), auth, ua.pk, asPub, salt), 'decrypt', body.slice(21 + idlen));
  let i = p.length - 1; while (i >= 0 && p[i] === 0) i--;
  if (p[i] !== 2) throw new Error('ERR_BAD_DELIMITER: the plaintext does not end with padding delimiter 2');
  return p.slice(0, i);
};
// VAPID (RFC 8292 sections 2 and 3): an ES256 JWT whose aud is the push resource origin and whose exp is at most 24 h ahead.
const json64 = (o) => b64u(utf8(JSON.stringify(o)));
export const vapidHeader = async (sk, pkRaw, endpoint, subject, now) => {
  const t = json64({ typ: 'JWT', alg: 'ES256' }) + '.' + json64({ aud: new URL(endpoint).origin, exp: now + 43200, sub: subject });
  const sig = new Uint8Array(await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, sk, utf8(t)));
  return `vapid t=${t}.${b64u(sig)}, k=${b64u(pkRaw)}`;
};
export const vapidCheck = async (header, endpoint, boundKey, now) => {
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
  if (!m) throw new Error('ERR_BAD_VAPID: no vapid t= and k= parameters');
  if (m[4] !== boundKey) throw new Error('ERR_VAPID_MISMATCH: the sender key is not the key the channel is restricted to');
  const claims = JSON.parse(new TextDecoder().decode(unb64u(m[2])));
  if (claims.aud !== new URL(endpoint).origin) throw new Error('ERR_VAPID_AUDIENCE: aud is not the origin of the push resource');
  if (!(claims.exp > now && claims.exp <= now + 86400)) throw new Error('ERR_VAPID_EXPIRY: exp is past or more than 24 hours ahead');
  const pk = await subtle.importKey('raw', unb64u(m[4]), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  if (!(await subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pk, unb64u(m[3]), utf8(m[1] + '.' + m[2])))) throw new Error('ERR_BAD_SIGNATURE: the VAPID JWT signature does not verify');
  return claims;
};
// CIDv1 raw sha2-256 in base32 lower case (multiformats): the name a received block is checked against (PT-03).
const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
const base32 = (b) => { let bits = 0, v = 0, o = ''; for (const x of b) { v = (v << 8) | x; bits += 8; while (bits >= 5) { o += B32[(v >>> (bits - 5)) & 31]; bits -= 5; } } if (bits) o += B32[(v << (5 - bits)) & 31]; return o; };
export const cidOf = async (bytes) => 'b' + base32(concat(Uint8Array.of(0x01, 0x55, 0x12, 0x20), await sha256(bytes)));
// The Autopush listener of a verdant-mcp host or an open Verdant tab (not the browser's own PushManager): the RFC 8030
// push service reached over its WebSocket protocol on 443. Liveness: an application ping {} every 45 s answered within
// 10 s, more than 60 s of silence, or a connection older than its jittered age cap (540 to 660 s) is a PROBE trigger,
// so the socket is closed and reopened with the saved uaid, and the pushes the service queued drain on reconnect.
// Each notification is decrypted (RFC 8291), acknowledged, checked by CIDv1 and handed on once per CID.
export const LIVENESS = { pingMs: 45000, pongMs: 10000, silenceMs: 60000, ageMs: 600000, jitterMs: 60000 };
export const listen = (opts) => {
  const L = { ...LIVENESS, ...(opts.liveness || {}) }, state = opts.state, seen = new Set();
  let ws = null, timers = [], last = 0, opened = 0, waitingPong = false, stopped = false;
  const clear = () => { timers.forEach(clearTimeout); timers.forEach(clearInterval); timers = []; };
  const probe = (why) => { clear(); if (opts.onProbe) opts.onProbe(why); try { ws && ws.close(); } catch (e) {} ws = null; if (!stopped) timers.push(setTimeout(open, 0)); };
  const open = () => {
    ws = opts.connect(opts.url || 'wss://push.services.mozilla.com/'); opened = Date.now(); last = opened; waitingPong = false;
    ws.onopen = () => ws.send(JSON.stringify({ messageType: 'hello', use_webpush: true, uaid: state.uaid || '', channelIDs: Object.values(state.channels).map((c) => c.id), broadcasts: {} }));
    ws.onclose = () => { if (ws) probe('closed'); };
    ws.onmessage = async (m) => {
      last = Date.now(); const text = typeof m.data === 'string' ? m.data : new TextDecoder().decode(m.data);
      if (text === '{}') { waitingPong = false; return; }
      const j = JSON.parse(text);
      if (j.messageType === 'hello') { if (state.uaid && j.uaid !== state.uaid) state.channels = {}; state.uaid = j.uaid; if (opts.onHello) opts.onHello(j); return; }
      if (j.messageType !== 'notification') return;
      ws.send(JSON.stringify({ messageType: 'ack', updates: [{ channelID: j.channelID, version: j.version, code: 100 }] }));
      const ch = Object.values(state.channels).find((c) => c.id === j.channelID); if (!ch) return;
      const block = await decryptPush(ch.ua, ch.auth, unb64u(j.data)); const cid = await cidOf(block);
      const duplicate = seen.has(cid); seen.add(cid); if (opts.onBlock) await opts.onBlock({ cid, block, duplicate, channel: ch.id });
    };
    const cap = L.ageMs - L.jitterMs + Math.floor(Math.random() * 2 * L.jitterMs);
    timers.push(setInterval(() => {
      const now = Date.now();
      if (waitingPong) return probe('pong-missed');
      if (now - last > L.silenceMs) return probe('silence');
      if (now - opened > cap) return probe('age');
      waitingPong = true; ws.send('{}'); timers.push(setTimeout(() => { if (waitingPong) probe('pong-missed'); }, L.pongMs));
    }, L.pingMs));
  };
  open();
  return { stop: () => { stopped = true; clear(); try { ws && ws.close(); } catch (e) {} ws = null; } };
};
// File transfer over the push inbox: a verdant/file-manifest/1 block (at most 3993 B) is {schema, label, path, size,
// sha256, fileCid or cid, chunks: [cid, ...]}, its chunks raw blocks of at most 3900 B in order, each named by its CIDv1 raw
// sha2-256. A manifest with wrapsManifest true names the JSON bytes of an inner manifest, split the same way, so a file
// whose flat manifest would pass the push cap is sent in levels, at most MANIFEST_DEPTH manifests deep. A manifest with
// contentEncoding gzip names gzipped bytes (RFC 1952) that are decoded with DecompressionStream (WHATWG Compression
// Streams) and checked against uncompressedSize and uncompressedSha256. Every level is checked before it is used.
export const MANIFEST_DEPTH = 3;
export class TransferRefusal extends Error { constructor(code, why) { super('refused ' + code + ': ' + why); this.code = code; } }
const isManifest = (b) => { try { const m = JSON.parse(new TextDecoder().decode(b)); return m && m.schema === 'verdant/file-manifest/1' && Array.isArray(m.chunks) ? m : null; } catch { return null; } };
async function gunzip(bytes) {
  try { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()); }
  catch { throw new TransferRefusal('ERR_BAD_ENCODING', 'the gzip bytes do not decode (RFC 1952)'); }
}
async function assemble(m, inboxBlock, depth) {
  const parts = [];
  for (const [i, c] of m.chunks.entries()) {
    const b = await inboxBlock(c);
    if (!b) throw new TransferRefusal('ERR_MISSING_CHUNK', 'chunk ' + i + ' of ' + m.chunks.length + ' at manifest level ' + depth + ', ' + c + ', is not in the push inbox');
    if ((await cidOf(b)) !== c) throw new TransferRefusal('ERR_CID_MISMATCH', 'chunk ' + i + ' at manifest level ' + depth + ' does not hash to ' + c);
    parts.push(b);
  }
  const file = concat(...parts);
  const whole = m.fileCid ?? m.cid;
  if ((await cidOf(file)) !== whole) throw new TransferRefusal('ERR_CID_MISMATCH', 'the bytes of manifest level ' + depth + ' do not hash to its ' + (m.fileCid !== undefined ? 'fileCid' : 'cid'));
  if (file.length !== m.size || hex(await sha256(file)) !== m.sha256) throw new TransferRefusal('ERR_SHA256_MISMATCH', 'the bytes of manifest level ' + depth + ' do not match its size and sha256');
  if (m.wrapsManifest) {
    if (depth >= MANIFEST_DEPTH) throw new TransferRefusal('ERR_MANIFEST_DEPTH', 'a manifest wraps manifests more than ' + MANIFEST_DEPTH + ' levels deep');
    const inner = isManifest(file);
    if (!inner) throw new TransferRefusal('ERR_BAD_BLOCK', 'manifest level ' + depth + ' wraps bytes that are no verdant/file-manifest/1');
    return assemble(inner, inboxBlock, depth + 1);
  }
  if (m.contentEncoding !== undefined) {
    if (m.contentEncoding !== 'gzip') throw new TransferRefusal('ERR_BAD_ENCODING', m.contentEncoding + ' is no content encoding of the push inbox, which is gzip');
    const plain = await gunzip(file);
    if (plain.length !== m.uncompressedSize || hex(await sha256(plain)) !== m.uncompressedSha256) throw new TransferRefusal('ERR_SHA256_MISMATCH', 'the decoded bytes do not match uncompressedSize and uncompressedSha256');
    return plain;
  }
  return file;
}
// receiveFile(cid, inboxBlock): the bytes a push-inbox CID names, a raw block as it is or a manifest reassembled.
export async function receiveFile(cid, inboxBlock) {
  const block = await inboxBlock(cid);
  if (!block) throw new TransferRefusal('ERR_MISSING_SOURCE', cid + ' names no block of the push inbox');
  if ((await cidOf(block)) !== cid) throw new TransferRefusal('ERR_CID_MISMATCH', 'the block does not hash to ' + cid);
  const m = isManifest(block);
  return m ? assemble(m, inboxBlock, 1) : block;
}
