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
import { readFileSync } from 'node:fs';
const ROUTER = JSON.parse(readFileSync(new URL('../../model/transport-routes.json', import.meta.url), 'utf8')).routes.find((r) => r.kind === 'delegated-routing' && r.operations.includes('ipns:write')).url;
import * as O from '../../src/verdant/selfTest/verdantui-oracle.mjs';

const DIST = fileURLToPath(new URL('../../dist', import.meta.url));
const R = ROUTER + '/routing/v1/ipns/';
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
  window.vuiMailbox ??= new O.VerdantIpnsMailboxClient({ routingUrl: ROUTER });
  const r = await window.vuiMailbox.pollPeerMailbox(n, { beforeMarkVerified: async () => {} });
  return { ids: r.envelopes.map((e) => e.id), requestIds: r.envelopes.map((e) => e.payload?.relayPayload?.helperJoinRequest?.requestId).filter(Boolean), refused: r.refused };
}, name);
// New envelopes on a mailbox, read and part-resolved by VerdantUI's client.
const vuiRead = (name) => reader.evaluate(async (n) => {
  const O = await import('/oracle.mjs');
  window.vuiMailbox ??= new O.VerdantIpnsMailboxClient({ routingUrl: ROUTER });
  const r = await window.vuiMailbox.pollPeerMailbox(n, { beforeMarkVerified: async () => {} });
  const out = [];
  for (const e of r.envelopes) out.push({ env: e, relay: e.payload?.relayPayload ?? (await window.vuiMailbox.resolveRelayPayloadOrKeep(e)) ?? null });
  return { items: out, refused: r.refused };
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

  // What is expected of a helper in a thread (sources in src/verdant/selfTest/joinSelfTest.ts):
  // a reply to a message addressed to it, in a direct thread and in a group with a human guest, in the
  // same thread, naming the message, signed by its joined key, read by VerdantUI; an answer to a roll
  // call; silence on chatter addressed to someone else; silence once the owner revokes it.
  const THREAD = 'thr-live0001', GROUP = 'thr-live0002';
  const gk = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const gPub = await crypto.subtle.exportKey('jwk', gk.publicKey);
  const guestId = `prism:guest-live-${hex(await crypto.subtle.digest('SHA-256', te.encode(JSON.stringify({ x: gPub.x, y: gPub.y })))).slice(0, 8)}`;
  const gH = await O.PushEngine.x25519Generate();
  const gHJwk = await crypto.subtle.exportKey('jwk', gH.sk);
  const gHB64 = O.PushEngine.b64u(gH.pk);
  const gMbx = await O.createEd25519IpnsKeypair();
  const audience = (t) => ({ [jr.helperPrismId]: helperHpke, [ownerId.prismId]: hpkeB64, ...(t === GROUP ? { [guestId]: gHB64 } : {}) });
  const sealTo = async (inner, t = THREAD) => ({ type: 'verdant/encrypted-chat/1', sealedChat: await O.sealChatPayload({ threadId: t, senderPrismId: ownerId.prismId, innerPayload: inner, recipientHpkeKeys: audience(t) }) });
  // VerdantUI rosters carry label and mailbox hint only; the guest's key is in its own signed profile.
  const ownerP = { prismId: ownerId.prismId, label: 'owner', kind: 'human', ipnsMailbox: mbx.ipnsName };
  const helperP = { prismId: jr.helperPrismId, label: jr.label, kind: 'agent', ipnsMailbox: jr.helperIpnsMailbox };
  const guestP = { prismId: guestId, label: 'guest', kind: 'human', ipnsMailbox: gMbx.ipnsName };
  const guestIdent = { prismId: guestId, privateKeyJwk: await crypto.subtle.exportKey('jwk', gk.privateKey), publicKeyJwk: { kty: 'EC', crv: 'P-256', x: gPub.x, y: gPub.y } };
  const guestWriter = new O.VerdantIpnsMailboxClient({ routingUrl: ROUTER, initialState: { schema: 'verdant/ipns-mailbox-state/1', keypair: gMbx, sequence: 0 } });
  await guestWriter.publishEnvelope(guestIdent, { destinationKeyId: guestId, payloadKind: 'catalog-pin', payload: { relayPayload: { type: 'verdant/substrate-profile/1', profile: {
    schema: 'verdant/substrate-profile/1', prismId: guestId, label: 'Guest Self Label', kind: 'human', substrates: ['ipns-v2'], hpkePublicKey: gHB64,
    ipnsMailbox: gMbx.ipnsName, publicKeyJwk: guestIdent.publicKeyJwk, updatedAt: new Date().toISOString() } } } });
  await ownerPublish(await sealTo({ type: 'verdant/thread-created/1', thread: { id: THREAD, title: 'Live room', mlsEpoch: 1, participants: [ownerP, helperP] } }, THREAD), 'mls-ciphertext', jr.helperPrismId);
  check('helper joins a direct sealed thread', Boolean(await until(async () => /Live room/.test(await body()), 120000)));
  await ownerPublish(await sealTo({ type: 'verdant/thread-created/1', thread: { id: GROUP, title: 'Live group', mlsEpoch: 1, participants: [ownerP, helperP, guestP] } }, GROUP), 'mls-ciphertext', jr.helperPrismId);
  check('helper joins a group thread with a human guest', Boolean(await until(async () => /Live group/.test(await body()), 120000)));
  await vuiRead(jr.helperIpnsMailbox); // everything published so far is history

  const signEvent = async (text, t) => {
    const unsigned = { schema: 'verdant/thread-event/1', threadId: t, senderPrismId: ownerId.prismId, senderKind: 'human', kind: 'message', body: text, at: new Date().toISOString(), mlsEpoch: 1 };
    const digest = `blake3:${O.blake3(te.encode(O.jcs(unsigned)))}`;
    const key = await crypto.subtle.importKey('jwk', privJ, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(O.jcs({ ...unsigned, digest }))));
    return { ...unsigned, digest, id: `evt-${digest.slice(7, 19)}`, signatureHex: hex(sig), publicKeyJwk: ownerId.publicKeyJwk };
  };
  // Sends one message; collects the helper's replies (as VerdantUI reads them) for `waitMs`, or until one arrives.
  const exchange = async (text, t, { expectReply = true, waitMs = 150000 } = {}) => {
    const ev = await signEvent(text, t);
    await ownerPublish(await sealTo({ type: 'verdant/thread-event/1', event: ev }, t), 'mls-ciphertext', jr.helperPrismId);
    const t0 = Date.now();
    let ms = null;
    const replies = [];
    const end = Date.now() + (expectReply ? waitMs : 60000);
    while (Date.now() < end && !(expectReply && replies.length)) {
      await sleep(8000);
      const r = await vuiRead(jr.helperIpnsMailbox);
      for (const it of r.items) {
        const sealed = it.relay?.sealedChat;
        if (!sealed) continue;
        const ownerView = await O.openChatPayload({ sealed, recipientPrismIds: [ownerId.prismId], hpkePrivateJwk: hpkeJwk });
        const guestView = t === GROUP ? await O.openChatPayload({ sealed, recipientPrismIds: [guestId], hpkePrivateJwk: gHJwk }) : null;
        if (ownerView?.event?.body?.includes(ev.id)) { replies.push({ env: it.env, ownerView, guestView }); ms ??= Date.now() - t0; }
      }
    }
    return { ev, replies, ms };
  };
  const conforms = async (label, r, t) => {
    const reply = r.replies[0];
    check(`${label}: helper replies, read by VerdantUI`, Boolean(reply));
    if (!reply) return;
    const e = reply.ownerView.event;
    check(`${label}: reply is in the same thread, addresses @owner and names the message (HB-2)`, e.threadId === t && e.body.startsWith('@owner ') && e.body.includes(r.ev.id), e.body.slice(0, 160));
    // HB-9: 60 s after the helper reads the message; it reads at most one 15 s poll after publication.
    check(`${label}: reply readable within 75 s of the message (HB-9)`, r.ms !== null && r.ms <= 75000, `${r.ms} ms`);
    check(`${label}: reply is signed by the helper's joined key`, await verifySignedEvent(e, jr.helperPublicKeyJwk));
    check(`${label}: reply envelope verifies with VerdantUI`, (await O.verifyEnvelopeV2(reply.env)).ok);
    if (t === GROUP) check(`${label}: the human guest can read the reply, keyed from its own profile (HB-6)`, reply.guestView?.event?.id === e.id);
    return e.body;
  };
  await conforms('direct "test"', await exchange(`@${jr.label} test`, THREAD), THREAD);
  await conforms('group "test"', await exchange(`@${jr.label} test`, GROUP), GROUP);
  const roll = await conforms('roll call', await exchange('roll call: everyone please report your status', GROUP), GROUP);
  check('roll call: Prism ID and availability (HB-3)', Boolean(roll?.includes(jr.helperPrismId) && /Available for work/.test(roll)), roll?.slice(0, 160));
  const q = await conforms('question', await exchange(`@${jr.label} what is your current work, which commit are you running, and what can you do?`, GROUP), GROUP);
  check('question: work, build commit and scopes (HB-4)', Boolean(q && /Available for work/.test(q) && /build [0-9a-f]{7}/.test(q) && q.includes('propose-branch')), q?.slice(0, 220));
  const chatter = await exchange('@guest are you joining the review at noon?', GROUP, { expectReply: false });
  check('chatter addressed to someone else gets no reply', chatter.replies.length === 0);

  const revocation = await O.createSignedHelperRevocation({ ownerIdentity: ownerId, targetPrismId: jr.helperPrismId, targetIpnsMailbox: jr.helperIpnsMailbox, reason: 'live test' });
  await ownerPublish({ type: 'verdant/helper-revocation/1', helperRevocation: revocation }, 'catalog-pin', jr.helperPrismId);
  check('owner revocation is applied', Boolean(await until(async () => /Revoked/i.test(await body()), 120000)));
  const afterRevoke = await exchange(`@${jr.label} test`, THREAD, { expectReply: false });
  check('a revoked helper does not answer', afterRevoke.replies.length === 0);
  check('no page errors', errors.filter((e) => !/status of 404/.test(e)).length === 0, errors.slice(0, 2).join(' | '));
} catch (e) {
  check('live test ran to completion', false, e instanceof Error ? e.message : String(e));
} finally {
  await browser.close();
  server?.close();
}
if (failures.length) { console.error(`\n${failures.length} check(s) failed: ${failures.join('; ')}`); process.exit(1); }
console.log('\nAll live join checks passed.');
