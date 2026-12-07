/**
 * End-to-end helper join and messaging handshake, pre-production, on the real public router.
 *  1. An owner Prism ID (P-256 key bound to its prism: id) creates a helper join link with VerdantUI's code.
 *  2. The release build of verdant-x joins through its GUI form.
 *  3. VerdantUI's own poll loop picks up the join request; the owner approves it (signed authorization).
 *  4. The owner adds the helper to a sealed thread.
 *  5. Handshake: the owner sends "test"; the helper answers "test received" in that thread, signed by its
 *     joined key, and VerdantUI's poll loop picks it up.
 * Writes only throwaway records under fresh keys. Set LIVE_URL to test a deployed site.
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as O from '../../src/verdant/selfTest/verdantui-oracle.mjs';

const DIST = fileURLToPath(new URL('../../dist', import.meta.url));
const R = 'https://delegated-ipfs.dev/routing/v1/ipns/';
const te = new TextEncoder(), td = new TextDecoder();
const failures = [];
const check = (n, ok, d = '') => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}${d ? ` — ${d}` : ''}`); if (!ok) failures.push(n); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms, step = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(step); } return null; };
const hex = (b) => Buffer.from(b).toString('hex');

let server;
{
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
  server = createServer(async (req, res) => {
    if (req.url === '/oracle.mjs') {
      res.setHeader('content-type', 'text/javascript');
      return res.end(await readFile(fileURLToPath(new URL('../../src/verdant/selfTest/verdantui-oracle.mjs', import.meta.url))));
    }
    const path = decodeURIComponent(req.url.split('?')[0]).replace(/^\/verdant-x/, '');
    try {
      const file = !extname(path) || path.endsWith('/') ? 'index.html' : path;
      res.setHeader('content-type', types[extname(file)] ?? 'application/octet-stream');
      res.end(await readFile(join(DIST, file)));
    } catch { res.statusCode = 404; res.end(); }
  });
  await new Promise((r) => server.listen(0, r));
}
const local = `http://localhost:${server.address().port}`;
const url = process.env.LIVE_URL || `${local}/verdant-x/`;

const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const privJ = await crypto.subtle.exportKey('jwk', kp.privateKey), pubJ = await crypto.subtle.exportKey('jwk', kp.publicKey);
const fp = hex(await crypto.subtle.digest('SHA-256', te.encode(JSON.stringify({ x: pubJ.x, y: pubJ.y })))).slice(0, 8);
const ownerId = { prismId: `prism:owner-live-${fp}`, privateKeyJwk: privJ, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: pubJ.x, y: pubJ.y } };
const mbx = await O.createEd25519IpnsKeypair();
const hp = await O.PushEngine.x25519Generate();
const hpkeJwk = await crypto.subtle.exportKey('jwk', hp.sk);
const hpkeB64 = O.PushEngine.b64u(hp.pk);
const inv = await O.createHelperInviteLink({ ownerIdentity: ownerId, ownerIpnsMailbox: mbx.ipnsName, ownerHpkePublicKey: hpkeB64, label: 'live-check', scopes: ['chat', 'propose-branch'], releaseSourceUrl: 'https://example.invalid/mcp', baseUrl: 'https://afflom.github.io/VerdantUI/' });

const get = async (n) => { try { const r = await fetch(R + n + '?cb=' + Date.now() + Math.random().toString(36).slice(2, 6), { headers: { Accept: 'application/vnd.ipfs.ipns-record' } }); return { s: r.status, b: new Uint8Array(await r.arrayBuffer()) }; } catch { return { s: 0, b: new Uint8Array() }; } };
const readEnv = async (name, minSeq = 0) => {
  const r = await get(name);
  if (r.s !== 200 || r.b.length < 100) return null;
  const v = await O.verifyAndDecodeIpnsV2Record(name, r.b);
  if (!v.ok || v.sequence < minSeq) return null;
  return { seq: v.sequence, env: JSON.parse(td.decode(v.embeddedBytes)) };
};
let ownerSeq = 0;
const ownerPublish = async (relayPayload, payloadKind = 'catalog-pin', dest) => {
  ownerSeq += 1;
  const env = await O.createSignedEnvelopeV2(ownerId, { deliveryClass: 'persistent', payloadKind, destinationKeyId: dest, payload: { seq: ownerSeq, relayPayload } });
  const rec = await O.createSignedIpnsV2Record({ privateKeyJwk: mbx.privateKeyJwk, value: `/ipfs/${O.encodeIdentityCidV1(te.encode(JSON.stringify(env)))}`, sequence: ownerSeq, v2Only: true });
  const r = await fetch(R + mbx.ipnsName, { method: 'PUT', headers: { 'Content-Type': 'application/vnd.ipfs.ipns-record' }, body: rec });
  if (!r.ok) throw new Error(`owner PUT ${r.status}`);
};

const verifySignedEvent = async (ev, expectedJwk) => {
  if (!ev?.signatureHex || !ev.publicKeyJwk || ev.publicKeyJwk.x !== expectedJwk.x || ev.publicKeyJwk.y !== expectedJwk.y) return false;
  const { id: _i, digest, signatureHex, publicKeyJwk, ...unsigned } = ev;
  if (digest !== `blake3:${O.blake3(te.encode(O.jcs(unsigned)))}`) return false;
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: publicKeyJwk.x, y: publicKeyJwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const sig = new Uint8Array(signatureHex.match(/../g).map((h) => parseInt(h, 16)));
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, te.encode(O.jcs({ ...unsigned, digest })));
};

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
const page = await (await browser.newContext()).newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const body = async () => (await page.innerText('body')).replace(/\s+/g, ' ');
// VerdantUI's own poll loop (its mailbox client, durable head), in a browser page of its own.
const reader = await (await browser.newContext()).newPage();
await reader.goto(`${local}/verdant-x/`);
const vuiPoll = (name) => reader.evaluate(async (n) => {
  const O = await import('/oracle.mjs');
  window.vuiMailbox ??= new O.VerdantIpnsMailboxClient({ routingUrl: 'https://delegated-ipfs.dev' });
  const r = await window.vuiMailbox.pollPeerMailbox(n, { beforeMarkVerified: async () => {} });
  return { ids: r.envelopes.map((e) => e.id), requestIds: r.envelopes.map((e) => e.payload?.relayPayload?.helperJoinRequest?.requestId).filter(Boolean), refused: r.refused };
}, name);
try {
  await page.goto(url);
  check('release build has no self-test control', (await page.locator('#verdant-self-test-run').count()) === 0);
  await page.fill('#verdant-helper-join-token', inv.url);
  await page.click('button[type=submit]');
  const drop = await until(() => readEnv(inv.payload.card.joinDropIpnsName), 60000);
  check('join request is readable from the real router', Boolean(drop));
  if (!drop) throw new Error('no join request');
  check('join envelope/2 verifies with VerdantUI', (await O.verifyEnvelopeV2(drop.env)).ok);
  const jr = drop.env.payload.relayPayload.helperJoinRequest;
  const jv = await O.verifyHelperJoinRequest({ request: jr, activeInvite: inv.record, revokedPrismIds: new Set() });
  check('join request verifies with VerdantUI', jv.ok, jv.reason ?? '');
  let lastRefused = [];
  const seen = await until(async () => { const r = await vuiPoll(inv.payload.card.joinDropIpnsName); lastRefused = r.refused; return r.requestIds.includes(jr.requestId); }, 120000, 10000);
  check('VerdantUI\'s poll loop picks up the join request', Boolean(seen), lastRefused.join(' | '));
  const prof = await until(() => readEnv(jr.helperIpnsMailbox), 60000);
  check('helper profile is readable from the real router', Boolean(prof));
  if (!prof) throw new Error('no profile');
  const helperHpke = prof.env.payload.relayPayload.profile.hpkePublicKey;

  const authz = await O.createSignedHelperAuthorization({ ownerIdentity: ownerId, joinRequest: jr, revokedPrismIds: new Set() });
  await ownerPublish({ type: O.HELPER_AUTHORIZATION_SCHEMA, helperAuthorization: authz }, 'catalog-pin', jr.helperPrismId);
  check('helper links after owner approval', Boolean(await until(async () => (await body()).includes(authz.grantId), 120000)));

  const THREAD = 'thr-live0001';
  const sealTo = async (inner) => ({ type: 'verdant/encrypted-chat/1', sealedChat: await O.sealChatPayload({ threadId: THREAD, senderPrismId: ownerId.prismId, innerPayload: inner, recipientHpkeKeys: { [jr.helperPrismId]: helperHpke, [ownerId.prismId]: hpkeB64 } }) });
  await ownerPublish(await sealTo({ type: 'verdant/thread-created/1', thread: { id: THREAD, title: 'Live room', mlsEpoch: 1, participants: [
    { prismId: ownerId.prismId, label: 'owner', kind: 'human', ipnsMailbox: mbx.ipnsName, hpkePublicKey: hpkeB64 },
    { prismId: jr.helperPrismId, label: jr.label, kind: 'agent', ipnsMailbox: jr.helperIpnsMailbox, hpkePublicKey: helperHpke } ] } }), 'mls-ciphertext', jr.helperPrismId);
  check('helper joins the sealed thread', Boolean(await until(async () => /Live room/.test(await body()), 120000)));

  const unsigned = { schema: 'verdant/thread-event/1', threadId: THREAD, senderPrismId: ownerId.prismId, senderKind: 'human', kind: 'message', body: 'test', at: new Date().toISOString(), mlsEpoch: 1 };
  const digest = `blake3:${O.blake3(te.encode(O.jcs(unsigned)))}`;
  const key = await crypto.subtle.importKey('jwk', privJ, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(O.jcs({ ...unsigned, digest }))));
  const ev = { ...unsigned, digest, id: `evt-${digest.slice(7, 19)}`, signatureHex: hex(sig), publicKeyJwk: ownerId.publicKeyJwk };
  const baseSeq = (await readEnv(jr.helperIpnsMailbox))?.seq ?? 0;
  await ownerPublish(await sealTo({ type: 'verdant/thread-event/1', event: ev }), 'mls-ciphertext', jr.helperPrismId);
  const reply = await until(() => readEnv(jr.helperIpnsMailbox, baseSeq + 1), 240000, 5000);
  check('helper answers the "test" handshake over the real router', Boolean(reply));
  if (reply) {
    check('reply envelope/2 verifies with VerdantUI', (await O.verifyEnvelopeV2(reply.env)).ok);
    const replySeen = await until(async () => { const r = await vuiPoll(jr.helperIpnsMailbox); lastRefused = r.refused; return r.ids.includes(reply.env.id); }, 120000, 10000);
    check('VerdantUI\'s poll loop picks up the reply', Boolean(replySeen), lastRefused.join(' | '));
    const inner = await O.openChatPayload({ sealed: reply.env.payload.relayPayload.sealedChat, recipientPrismIds: [ownerId.prismId], hpkePrivateJwk: hpkeJwk });
    check('owner decrypts "test received" in the same thread', inner?.event?.body === 'test received' && inner?.event?.threadId === THREAD, inner?.event?.body ?? '');
    check('"test received" is signed by the helper\'s joined key', await verifySignedEvent(inner?.event, jr.helperPublicKeyJwk));
  }
  check('no page errors', errors.filter((e) => !/status of 404/.test(e)).length === 0, errors.slice(0, 2).join(' | '));
} catch (e) {
  check('live test ran to completion', false, e instanceof Error ? e.message : String(e));
} finally {
  await browser.close();
  server?.close();
}
if (failures.length) { console.error(`\n${failures.length} check(s) failed: ${failures.join('; ')}`); process.exit(1); }
console.log('\nAll live join checks passed.');
