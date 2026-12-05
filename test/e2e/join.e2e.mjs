/**
 * End-to-end helper join against VerdantUI's own implementation (see oracle/README.md).
 *
 * Plays the VerdantUI owner and the public IPNS router around a headless browser running the built
 * app (`dist/`). Every PUT the app makes is validated by VerdantUI's verifier before it is stored.
 * Covers: invite, join request, approval, thread, signed message, signed encrypted reply, reload,
 * and the refusals (unsigned event, forged IPNS record, bad signature on an envelope).
 * Exits non-zero if any check fails.
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as O from './oracle/verdantui-oracle.mjs';

const DIST = fileURLToPath(new URL('../../dist', import.meta.url));
const te = new TextEncoder();
const td = new TextDecoder();
const failures = [];
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures.push(name);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms, step = 1000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await fn();
    if (v) return v;
    await sleep(step);
  }
  return null;
};

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0]).replace(/^\/verdant-x/, '');
  try {
    const file = !extname(path) || path.endsWith('/') ? 'index.html' : path;
    const body = await readFile(join(DIST, file));
    res.setHeader('content-type', types[extname(file)] ?? 'application/octet-stream');
    res.end(body);
  } catch {
    res.statusCode = 404;
    res.end();
  }
});
await new Promise((r) => server.listen(0, r));
const port = server.address().port;

// --- the VerdantUI owner
const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const privJ = await crypto.subtle.exportKey('jwk', kp.privateKey);
const pubJ = await crypto.subtle.exportKey('jwk', kp.publicKey);
const fp = Buffer.from(
  await crypto.subtle.digest('SHA-256', te.encode(JSON.stringify({ x: pubJ.x, y: pubJ.y }))),
).toString('hex').slice(0, 8);
const ownerId = {
  prismId: `prism:owner-test-${fp}`,
  privateKeyJwk: privJ,
  publicKeyJwk: { kty: 'EC', crv: 'P-256', x: pubJ.x, y: pubJ.y },
};
const ownerMbx = await O.createEd25519IpnsKeypair();
const ownerHpke = await O.PushEngine.x25519Generate();
const ownerHpkeJwk = await crypto.subtle.exportKey('jwk', ownerHpke.sk);
const ownerHpkeB64 = O.PushEngine.b64u(ownerHpke.pk);
const invite = await O.createHelperInviteLink({
  ownerIdentity: ownerId,
  ownerIpnsMailbox: ownerMbx.ipnsName,
  ownerHpkePublicKey: ownerHpkeB64,
  label: 'designer-helper-e2e',
  scopes: ['chat', 'propose-branch'],
  releaseSourceUrl: 'https://example.invalid/mcp',
  baseUrl: 'https://afflom.github.io/VerdantUI/',
});

// --- the public IPNS router (Delegated Routing V1), validating every PUT with VerdantUI's verifier
const store = new Map();
const puts = [];
const rejected = [];
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,PUT,OPTIONS', 'access-control-allow-headers': '*' };
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 } });
const outside = [];
await ctx.route('**/*', async (route) => {
  const url = route.request().url();
  if (url.startsWith(`http://localhost:${port}/`)) return route.continue();
  const m = /^https:\/\/delegated-ipfs\.dev\/routing\/v1\/ipns\/(.+)$/.exec(url);
  if (!m) {
    outside.push(url);
    return route.abort();
  }
  const name = decodeURIComponent(m[1]);
  const req = route.request();
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  if (req.method() === 'GET') {
    const rec = store.get(name);
    return rec
      ? route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/vnd.ipfs.ipns-record' }, body: Buffer.from(rec) })
      : route.fulfill({ status: 404, headers: cors, body: 'not found' });
  }
  if (req.method() === 'PUT') {
    const body = new Uint8Array(req.postDataBuffer() ?? []);
    const v = await O.verifyAndDecodeIpnsV2Record(name, body);
    if (!v.ok) {
      rejected.push({ name, reason: v.reason });
      return route.fulfill({ status: 422, headers: cors, body: v.reason });
    }
    store.set(name, body);
    puts.push({ name, seq: v.sequence, embedded: v.embeddedBytes });
    return route.fulfill({ status: 200, headers: cors, body: 'ok' });
  }
  return route.continue();
});
const page = await ctx.newPage();
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));
page.on('console', (m) => m.type() === 'error' && pageErrors.push(m.text()));
const bodyText = async () => (await page.innerText('body')).replace(/\s+/g, ' ');

try {
  // 1. join
  await page.goto(`http://localhost:${port}/verdant-x/`);
  await page.waitForSelector('#verdant-helper-join-token');
  check('starts with no profile', /0 Sandboxed Profiles/i.test(await bodyText()));
  await page.fill('#verdant-helper-join-token', invite.url);
  await page.click('button[type=submit]');
  const dropPut = await until(() => puts.find((p) => p.name === invite.payload.card.joinDropIpnsName), 15000);
  check('join request reaches the invite drop mailbox', Boolean(dropPut));
  const dropEnv = JSON.parse(td.decode(dropPut.embedded));
  const v = await O.verifyEnvelopeV2(dropEnv);
  check('join envelope/2 verifies with VerdantUI', v.ok, v.ok ? '' : v.reason);
  const joinReq = dropEnv.payload.relayPayload.helperJoinRequest;
  const jv = await O.verifyHelperJoinRequest({ request: joinReq, activeInvite: invite.record, revokedPrismIds: new Set() });
  check('join request verifies with VerdantUI', jv.ok, jv.ok ? '' : jv.reason);
  check('helper Prism ID binds its P-256 key', await (async () => {
    const f = Buffer.from(await crypto.subtle.digest('SHA-256', te.encode(JSON.stringify({ x: joinReq.helperPublicKeyJwk.x, y: joinReq.helperPublicKeyJwk.y })))).toString('hex').slice(0, 8);
    return joinReq.helperPrismId.endsWith(f);
  })());
  const profPut = await until(() => puts.find((p) => p.name === joinReq.helperIpnsMailbox), 15000);
  check('helper announces its profile on its own mailbox', Boolean(profPut));
  const profEnv = JSON.parse(td.decode(profPut.embedded));
  check('profile envelope/2 verifies with VerdantUI', (await O.verifyEnvelopeV2(profEnv)).ok);
  const helperHpke = profEnv.payload.relayPayload.profile.hpkePublicKey;
  check('shows pending approval', /pending/i.test(await bodyText()));

  // 2. owner approves
  let ownerSeq = 0;
  const ownerPublish = async (relayPayload, payloadKind = 'catalog-pin') => {
    ownerSeq += 1;
    const env = await O.createSignedEnvelopeV2(ownerId, {
      deliveryClass: 'persistent', payloadKind, destinationKeyId: joinReq.helperPrismId,
      payload: { seq: ownerSeq, relayPayload },
    });
    const bytes = te.encode(JSON.stringify(env));
    store.set(ownerMbx.ipnsName, await O.createSignedIpnsV2Record({
      privateKeyJwk: ownerMbx.privateKeyJwk, value: `/ipfs/${O.encodeIdentityCidV1(bytes)}`, sequence: ownerSeq, v2Only: true,
    }));
  };
  const authz = await O.createSignedHelperAuthorization({ ownerIdentity: ownerId, joinRequest: joinReq, revokedPrismIds: new Set() });
  await ownerPublish({ type: O.HELPER_AUTHORIZATION_SCHEMA, helperAuthorization: authz });
  check('helper becomes linked after owner approval', Boolean(await until(async () => /linked/i.test(await bodyText()) && bodyText().then((t) => t.includes(authz.grantId)), 60000, 2000)));

  // 3. thread + signed message -> signed encrypted reply
  const THREAD = 'thr-e2e0001';
  const sealTo = async (inner) => ({
    type: 'verdant/encrypted-chat/1',
    sealedChat: await O.sealChatPayload({
      threadId: THREAD, senderPrismId: ownerId.prismId, innerPayload: inner,
      recipientHpkeKeys: { [joinReq.helperPrismId]: helperHpke, [ownerId.prismId]: ownerHpkeB64 },
    }),
  });
  const signEvent = async (body) => {
    const unsigned = { schema: 'verdant/thread-event/1', threadId: THREAD, senderPrismId: ownerId.prismId, senderKind: 'human', kind: 'message', body, at: new Date().toISOString(), mlsEpoch: 1 };
    const digest = `blake3:${O.blake3(te.encode(O.jcs(unsigned)))}`;
    const key = await crypto.subtle.importKey('jwk', ownerId.privateKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
    const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(O.jcs({ ...unsigned, digest }))));
    return { ...unsigned, digest, id: `evt-${digest.slice(7, 19)}`, signatureHex: Buffer.from(sig).toString('hex'), publicKeyJwk: ownerId.publicKeyJwk };
  };
  await ownerPublish(await sealTo({
    type: 'verdant/thread-created/1',
    thread: { id: THREAD, title: 'E2E room', mlsEpoch: 1, participants: [
      { prismId: ownerId.prismId, label: 'owner', kind: 'human', ipnsMailbox: ownerMbx.ipnsName, hpkePublicKey: ownerHpkeB64 },
      { prismId: joinReq.helperPrismId, label: joinReq.label, kind: 'agent', ipnsMailbox: joinReq.helperIpnsMailbox, hpkePublicKey: helperHpke },
    ] },
  }), 'mls-ciphertext');
  check('helper joins the sealed thread', Boolean(await until(async () => /E2E room/.test(await bodyText()), 40000, 2000)));
  const helperPuts = () => puts.filter((p) => p.name === joinReq.helperIpnsMailbox);
  const ev = await signEvent(`@${joinReq.label} roll call: please report your status.`);
  await ownerPublish(await sealTo({ type: 'verdant/thread-event/1', event: ev }), 'mls-ciphertext');
  const reply = await until(() => helperPuts().find((p) => p.seq > 1), 90000, 2000);
  check('helper replies to a signed message', Boolean(reply));
  const replyEnv = JSON.parse(td.decode(reply.embedded));
  check('reply envelope/2 verifies with VerdantUI', (await O.verifyEnvelopeV2(replyEnv)).ok);
  const inner = await O.openChatPayload({ sealed: replyEnv.payload.relayPayload.sealedChat, recipientPrismIds: [ownerId.prismId], hpkePrivateJwk: ownerHpkeJwk });
  check('owner decrypts the reply and its signature verifies', Boolean(inner?.event?.body?.includes(ev.id)) && Boolean(inner?.event?.signatureHex));

  // 4. refusals: none of these may produce a reply
  const base = helperPuts().length;
  const forged = { schema: 'verdant/thread-event/1', id: 'evt-forged000001', threadId: THREAD, senderPrismId: ownerId.prismId, senderKind: 'human', kind: 'message', body: `@${joinReq.label} roll call unsigned`, at: new Date().toISOString(), mlsEpoch: 1 };
  await ownerPublish(await sealTo({ type: 'verdant/thread-event/1', event: forged }), 'mls-ciphertext');
  await sleep(30000);
  check('refuses an unsigned event claiming to be the owner', helperPuts().length === base);

  const ev2 = await signEvent(`@${joinReq.label} roll call via a record signed by the wrong key`);
  const env2 = await O.createSignedEnvelopeV2(ownerId, { deliveryClass: 'persistent', payloadKind: 'mls-ciphertext', destinationKeyId: joinReq.helperPrismId, payload: { seq: 99, relayPayload: await sealTo({ type: 'verdant/thread-event/1', event: ev2 }) } });
  const attacker = await O.createEd25519IpnsKeypair();
  store.set(ownerMbx.ipnsName, await O.createSignedIpnsV2Record({ privateKeyJwk: attacker.privateKeyJwk, value: `/ipfs/${O.encodeIdentityCidV1(te.encode(JSON.stringify(env2)))}`, sequence: 99, v2Only: true }));
  await sleep(30000);
  check('refuses an IPNS record not signed by the mailbox key', helperPuts().length === base);

  const ev3 = await signEvent(`@${joinReq.label} roll call via an envelope signed by another key`);
  const other = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const otherPriv = await crypto.subtle.exportKey('jwk', other.privateKey);
  const otherPub = await crypto.subtle.exportKey('jwk', other.publicKey);
  const env3 = await O.createSignedEnvelopeV2({ prismId: ownerId.prismId, privateKeyJwk: otherPriv, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: otherPub.x, y: otherPub.y } }, { deliveryClass: 'persistent', payloadKind: 'mls-ciphertext', destinationKeyId: joinReq.helperPrismId, payload: { seq: 100, relayPayload: await sealTo({ type: 'verdant/thread-event/1', event: ev3 }) } });
  store.set(ownerMbx.ipnsName, await O.createSignedIpnsV2Record({ privateKeyJwk: ownerMbx.privateKeyJwk, value: `/ipfs/${O.encodeIdentityCidV1(te.encode(JSON.stringify(env3)))}`, sequence: 100, v2Only: true }));
  await sleep(30000);
  check('refuses an owner envelope signed by a key other than the pinned one', helperPuts().length === base);

  // 5. reload keeps the sandboxed profile
  await page.reload();
  check('profile resumes linked after reload', Boolean(await until(async () => /1 Sandboxed Profile/i.test(await bodyText()) && /linked/i.test(await bodyText()), 20000)));

  check('router never rejected a record the app published', rejected.length === 0, JSON.stringify(rejected));
  check('no requests leave the page except delegated routing', outside.length === 0, outside.slice(0, 3).join(' '));
  const realErrors = pageErrors.filter((e) => !/status of 404/.test(e));
  check('no page errors', realErrors.length === 0, realErrors.slice(0, 3).join(' | '));
} catch (err) {
  check('test ran to completion', false, err instanceof Error ? err.stack : String(err));
} finally {
  await browser.close();
  server.close();
}
if (failures.length) {
  console.error(`\n${failures.length} check(s) failed: ${failures.join('; ')}`);
  process.exit(1);
}
console.log('\nAll helper join checks passed.');
