// The durable root identity of a VerdantUI peer (Studio.Mailbox.History): one root Prism identity kept in IndexedDB or
// OPFS custody (W3C Indexed Database API 3.0; WHATWG File System Standard), never in localStorage, under persistent
// storage (navigator.storage.persist(), WHATWG Storage Standard), with its linked Prism IDs. Linked accounts such as GitHub,
// Google or Discord never change it: the Prism ID is the primary identity, whether a linked account is active or expired. Transport keys are derived from its P-256 private scalar with HKDF-SHA256 (RFC 5869) exactly as push-reference/
// derive.mjs does: salt verdant/agent-key-derivation/1, info vapid (P-256, a counter appended until the scalar is in
// range, FIPS 186-5), hpke-push-subscription (X25519, RFC 7748) and ipns-mailbox (an Ed25519 seed, RFC 8032). A key that
// predates derivation, such as an existing mailbox IPNS key, stays bound inside the root record. A root that cannot be
// loaded, or a corrupt one, is refused with ERR_ROOT_IDENTITY_UNAVAILABLE, never replaced by a new prism:device-* identity; transport keys
// found in another storage layer than the root are refused with ERR_SPLIT_KEY_STORAGE; a thread is shown when any ID of
// the linked set is a participant, else it is refused with ERR_NOT_PARTICIPANT.
export class Refusal extends Error { constructor(code, why) { super('refused ' + code + ': ' + why); this.code = code; } }
const te = new TextEncoder();
const b64u = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const N = BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
const SALT = te.encode('verdant/agent-key-derivation/1');
async function hk(ikm, info) {
  const k = await globalThis.crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await globalThis.crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: SALT, info: te.encode(info) }, k, 256));
}
const hexOf = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
const PKCS8 = { X25519: '302e020100300506032b656e04220420', Ed25519: '302e020100300506032b657004220420' };
const pk8 = (prefix, d) => Uint8Array.from([...prefix.match(/../g).map((h) => parseInt(h, 16)), ...d]);
const P256_PKCS8 = '3041020100301306072a8648ce3d020106082a8648ce3d030107042730250201010420';
export async function deriveKeys(root) {
  const ikm = unb64u(root.privateKeyJwk.d); const j = root.privateKeyJwk;
  const sc = BigInt('0x' + (hexOf(ikm) || '0'));
  if (ikm.length !== 32 || sc <= 0n || sc >= N) throw new Error('the root private key is no P-256 scalar');
  await globalThis.crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', d: j.d, x: j.x, y: j.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  let vapid;
  for (let i = 0; ; i++) {
    const b = await hk(ikm, 'vapid/' + i); const d = BigInt('0x' + hexOf(b));
    if (d > 0n && d < N) { const k = await globalThis.crypto.subtle.importKey('pkcs8', pk8(P256_PKCS8, b), { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']); vapid = await globalThis.crypto.subtle.exportKey('jwk', k); break; }
  }
  const x = await globalThis.crypto.subtle.importKey('pkcs8', pk8(PKCS8.X25519, await hk(ikm, 'hpke-push-subscription')), { name: 'X25519' }, true, ['deriveBits']);
  const e = await globalThis.crypto.subtle.importKey('pkcs8', pk8(PKCS8.Ed25519, await hk(ikm, 'ipns-mailbox')), { name: 'Ed25519' }, true, ['sign']);
  return { vapid, hpke: await globalThis.crypto.subtle.exportKey('jwk', x), ipns: await globalThis.crypto.subtle.exportKey('jwk', e) };
}
export async function loadIdentity(custody, otherLayers = [], storage = globalThis.navigator && globalThis.navigator.storage) {
  let root = null;
  try { root = await custody.get('verdant/root-identity/1'); } catch { root = null; }
  let persisted = false;
  try { persisted = !!(storage && (await storage.persist())); } catch { persisted = false; }
  if (!root || !root.prismId || !root.privateKeyJwk || !root.privateKeyJwk.d)
    throw new Refusal('ERR_ROOT_IDENTITY_UNAVAILABLE', 'the root Prism identity cannot be loaded from custody, so no identity is active and none is minted; recover it from the offline recovery file or a linked device');
  for (const layer of otherLayers) {
    const found = await layer.transportKeys();
    if (found && found.length) throw new Refusal('ERR_SPLIT_KEY_STORAGE', 'transport keys are held in ' + layer.name + ', apart from the root identity, so a reset of either could split them');
  }
  let derived;
  try { derived = await deriveKeys(root); } catch { throw new Refusal('ERR_ROOT_IDENTITY_UNAVAILABLE', 'the root identity record is corrupt, its private key is no P-256 scalar, so no identity is active and none is minted; recover it from the offline recovery file or a linked device'); }
  return { prismId: root.prismId, linked: [root.prismId, ...(root.linked || [])], keys: { ...derived, ...(root.boundKeys || {}) }, bound: Object.keys(root.boundKeys || {}), persisted };
}
export function threadVisible(thread, identity) {
  const ids = new Set(identity.linked);
  const by = thread.participants.find((p) => ids.has(p));
  if (!by) throw new Refusal('ERR_NOT_PARTICIPANT', 'no Prism ID of the linked set ' + identity.linked.join(', ') + ' is a participant of ' + thread.id);
  return { thread: thread.id, as: by };
}
// One root store for every caller. VerdantUI 7d716e2 kept four records in localStorage, each minted again when it was
// missing or did not parse: verdant-ui:device-identity:v1 (DeviceSyncSection), verdant_browser_prism_identity_v1
// (verdantStitchSync), the link flow of verdantIdentityV4, and verdant_public_ipns_mailbox_v1 (verdantIpnsMailbox, the
// mailbox Ed25519 keypair and its IPNS sequence). bootIdentity is the one entry point: it loads the root record, or
// migrates the legacy records into it in one write and then removes them, or mints a first identity only in a profile
// that holds no mailbox key and no threads, or refuses. The mailbox keypair and its sequence are bound inside the root
// record, so the IPNS sequence never goes back (IPNS Record V2: a lower sequence is never accepted).
export const ROOT = 'verdant/root-identity/1';
export const LEGACY = { identity: ['verdant-ui:device-identity:v1', 'verdant_browser_prism_identity_v1'], mailbox: 'verdant_public_ipns_mailbox_v1', history: 'verdant_messaging_platform_v1' };
const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
async function fingerprint(jwk) { return hexOf(new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', te.encode(JSON.stringify({ x: jwk.x, y: jwk.y }))))).slice(0, 8); }
export async function mintRoot(slug = '') {
  const kp = await globalThis.crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const privateKeyJwk = await globalThis.crypto.subtle.exportKey('jwk', kp.privateKey);
  const fp = await fingerprint(privateKeyJwk);
  const clean = typeof slug === 'string' ? slug.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') : '';
  return { schema: ROOT, prismId: clean ? 'prism:' + clean + '-' + fp : 'prism:' + fp, privateKeyJwk, linked: [], boundKeys: {} };
}
export async function bootIdentity({ custody, legacy, chainSigner = null, threadsHeld = false, storage, slug = '' }) {
  let root = null;
  try { root = await custody.get(ROOT); } catch { root = null; }
  const records = LEGACY.identity.map((k) => parse(legacy.getItem(k))).filter((r) => r && typeof r.prismId === 'string' && r.prismId.startsWith('prism:') && r.privateKeyJwk);
  const mailbox = parse(legacy.getItem(LEGACY.mailbox));
  const mailboxHeld = !!(mailbox && mailbox.keypair && String(mailbox.keypair.ipnsName || '').startsWith('k51'));
  const legacyLayer = { name: 'localStorage', transportKeys: async () => (parse(legacy.getItem(LEGACY.mailbox)) ? ['ipns'] : []) };
  if (root) return { ...(await loadIdentity(custody, [legacyLayer], storage)), boot: 'loaded' };
  if (records.length) {
    const ids = [...new Set(records.map((r) => r.prismId))];
    const pick = chainSigner && ids.includes(chainSigner) ? chainSigner : ids.length === 1 ? ids[0] : null;
    if (!pick) throw new Refusal('ERR_ROOT_IDENTITY_UNAVAILABLE', 'the legacy records name ' + ids.join(' and ') + ' and no held mailbox chain is signed by one of them, so none is chosen and none is minted; link them from a device that holds the root');
    const chosen = records.find((r) => r.prismId === pick);
    const rec = { schema: ROOT, prismId: pick, privateKeyJwk: chosen.privateKeyJwk, linked: ids.filter((i) => i !== pick), boundKeys: mailboxHeld ? { ipns: mailbox.keypair, ipnsSequence: mailbox.sequence || 0 } : {} };
    await custody.put(ROOT, rec);
    for (const k of [...LEGACY.identity, LEGACY.mailbox]) legacy.removeItem(k);
    return { ...(await loadIdentity(custody, [legacyLayer], storage)), boot: 'migrated' };
  }
  if (!mailboxHeld && !threadsHeld) {
    await custody.put(ROOT, await mintRoot(slug));
    return { ...(await loadIdentity(custody, [legacyLayer], storage)), boot: 'minted' };
  }
  throw new Refusal('ERR_ROOT_IDENTITY_UNAVAILABLE', 'this profile holds a mailbox key or threads but no root identity, so no identity is minted in its place; recover it from the offline recovery file or a linked device');
}
