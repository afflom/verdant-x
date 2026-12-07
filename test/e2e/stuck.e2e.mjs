/**
 * A router that never answers must not leave the helper on "provisioning". The join ends as a visible
 * failure, survives a reload as one, and entering the same link again replaces it and delivers.
 * Runs against the test-mode build (npm run test:e2e builds it).
 */
import { chromium } from 'playwright';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
const ROUTER = JSON.parse(readFileSync(new URL('../../model/transport-routes.json', import.meta.url), 'utf8')).routes.find((r) => r.kind === 'delegated-routing' && r.operations.includes('ipns:write')).url;
import * as O from '../../src/verdant/selfTest/verdantui-oracle.mjs';

const DIST = fileURLToPath(new URL('../../dist-test', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' };
const server = createServer(async (req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0]).replace(/^\/verdant-x/, '');
  try {
    const file = !extname(path) || path.endsWith('/') ? 'index.html' : path;
    res.setHeader('content-type', types[extname(file)] ?? 'application/octet-stream');
    res.end(await readFile(join(DIST, file)));
  } catch { res.statusCode = 404; res.end(); }
});
await new Promise((r) => server.listen(0, r));
const url = `http://localhost:${server.address().port}/verdant-x/`;

const te = new TextEncoder();
const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const privJ = await crypto.subtle.exportKey('jwk', kp.privateKey), pubJ = await crypto.subtle.exportKey('jwk', kp.publicKey);
const fp = Buffer.from(await crypto.subtle.digest('SHA-256', te.encode(JSON.stringify({ x: pubJ.x, y: pubJ.y })))).toString('hex').slice(0, 8);
const ownerId = { prismId: `prism:owner-stuck-${fp}`, privateKeyJwk: privJ, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: pubJ.x, y: pubJ.y } };
const mbx = await O.createEd25519IpnsKeypair();
const h = await O.PushEngine.x25519Generate();
const inv = await O.createHelperInviteLink({ ownerIdentity: ownerId, ownerIpnsMailbox: mbx.ipnsName, ownerHpkePublicKey: O.PushEngine.b64u(h.pk), label: 'stuck-check', scopes: ['chat'], releaseSourceUrl: 'https://example.invalid/mcp', baseUrl: 'https://afflom.github.io/VerdantUI/' });

let hang = true;
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET,PUT,OPTIONS', 'access-control-allow-headers': '*' };
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined });
const ctx = await browser.newContext();
await ctx.route('**/*', (route) => {
  const u = route.request().url();
  if (u.startsWith(`http://localhost:`)) return route.continue();
  if (!u.startsWith(ROUTER + '/')) return route.abort();
  if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
  if (hang) return; // never answers
  return route.fulfill({ status: route.request().method() === 'GET' ? 404 : 200, headers: cors, body: 'x' });
});
const page = await ctx.newPage();
const body = async () => (await page.innerText('body')).replace(/\s+/g, ' ');
const failures = [];
const check = (n, ok) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${n}`); if (!ok) failures.push(n); };
const until = async (fn, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 1000)); } return false; };
try {
  await page.goto(url);
  await page.fill('#verdant-helper-join-token', inv.url);
  await page.click('button[type=submit]');
  check('join with an unresponsive router ends as a visible failure', await until(async () => /join-failed|failed|never delivered|HTTP 503/i.test(await body()), 120000));
  check('button is usable again', await until(async () => (await page.textContent('button[type=submit]')).includes('Join Helper'), 5000));
  hang = false;
  await page.reload();
  check('failed profile survives reload as a failure, not "provisioning"', await until(async () => /1 Sandboxed Profile/i.test(await body()), 20000) && !/Provisioning…/.test(await body()));
  await page.fill('#verdant-helper-join-token', inv.url);
  await page.click('button[type=submit]');
  check('same link again replaces it and delivers', await until(async () => /Pending Approval|Awaiting Human Approval/i.test(await body()) && /1 Sandboxed Profile/i.test(await body()), 60000));
} catch (e) { check(`ran to completion: ${e}`, false); }
// Storage that stalls or aborts every write must not hold the join either.
{
  const ctx2 = await browser.newContext();
  await ctx2.addInitScript(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...a) {
      const r = put.apply(this, a);
      try { this.transaction.abort(); } catch { /* already finished */ }
      return r;
    };
  });
  await ctx2.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('http://localhost:')) return route.continue();
    if (!u.startsWith(ROUTER + '/')) return route.abort();
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    return route.fulfill({ status: route.request().method() === 'GET' ? 404 : 200, headers: cors, body: 'x' });
  });
  const p2 = await ctx2.newPage();
  await p2.goto(url);
  await p2.fill('#verdant-helper-join-token', inv.url);
  await p2.click('button[type=submit]');
  check('join completes although storage aborts every write', await until(async () => /Awaiting Human Approval/i.test((await p2.innerText('body'))), 30000));
  await p2.reload();
  check('the helper survives a reload although storage aborted every write', await until(async () => /1 Sandboxed Profile/i.test(await p2.innerText('body')) && /Awaiting Human Approval/i.test(await p2.innerText('body')), 30000));
}

// A slow store (an origin shared with a busy VerdantUI) and a lost registry must not lose the helper.
{
  const ctx3 = await browser.newContext();
  await ctx3.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...a) {
      const req = open.apply(this, a);
      const wrap = (prop) => {
        let handler = null;
        Object.defineProperty(req, prop, { configurable: true, get: () => handler, set: (fn) => { handler = fn ? (ev) => setTimeout(() => fn.call(req, ev), 5000) : null; } });
      };
      wrap('onsuccess');
      return req;
    };
  });
  await ctx3.route('**/*', (route) => {
    const u = route.request().url();
    if (u.startsWith('http://localhost:')) return route.continue();
    if (!u.startsWith(ROUTER + '/')) return route.abort();
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    return route.fulfill({ status: route.request().method() === 'GET' ? 404 : 200, headers: cors, body: 'x' });
  });
  const p3 = await ctx3.newPage();
  await p3.goto(url);
  await p3.fill('#verdant-helper-join-token', inv.url);
  await p3.click('button[type=submit]');
  check('join completes on a slow store', await until(async () => /Awaiting Human Approval/i.test(await p3.innerText('body')), 60000));
  await p3.waitForTimeout(12000);
  await p3.reload();
  check('the helper survives a reload on a slow store', await until(async () => /1 Sandboxed Profile/i.test(await p3.innerText('body')) && /Awaiting Human Approval/i.test(await p3.innerText('body')), 60000));
  await p3.evaluate(() => { indexedDB.deleteDatabase('verdant-helper-profile-registry-v1'); localStorage.removeItem('verdant-x:profile-ids:v1'); });
  await p3.reload();
  check('the helper is recovered when the profile registry is lost', await until(async () => /1 Sandboxed Profile/i.test(await p3.innerText('body')) && /Awaiting Human Approval/i.test(await p3.innerText('body')), 60000));
}

// A busy owner mailbox read through a part cache whose IndexedDB reads never answer (a busy origin):
// the poll cycle must not wedge, and the approval, many messages back, must still link the helper.
{
  const records = new Map();
  const R = ROUTER + '/routing/v1/ipns/';
  const ctx4 = await browser.newContext();
  await ctx4.addInitScript(() => {
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (...a) {
      if (this.name === 'ipns_parts') return {}; // a request that never fires
      return get.apply(this, a);
    };
  });
  await ctx4.route('**/*', async (route) => {
    const req = route.request(); const u = req.url();
    if (u.startsWith('http://localhost:')) return route.continue();
    if (!u.startsWith(R)) return route.abort();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const name = decodeURIComponent(u.slice(R.length).split('?')[0]);
    if (req.method() === 'PUT') { records.set(name, req.postDataBuffer()); return route.fulfill({ status: 200, headers: cors }); }
    const rec = records.get(name);
    return rec ? route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/vnd.ipfs.ipns-record' }, body: rec }) : route.fulfill({ status: 404, headers: cors, body: 'x' });
  });
  const fetchImpl = async (input, init) => {
    const name = decodeURIComponent(String(input).slice(R.length).split('?')[0]);
    if (init?.method === 'PUT') { records.set(name, Buffer.from(init.body)); return new Response(null, { status: 200 }); }
    const rec = records.get(name);
    return rec ? new Response(rec, { status: 200 }) : new Response('x', { status: 404 });
  };
  const mbx4 = await O.createEd25519IpnsKeypair();
  const hp4 = await O.PushEngine.x25519Generate();
  const ownerHpke4 = O.PushEngine.b64u(hp4.pk);
  const inv4 = await O.createHelperInviteLink({ ownerIdentity: ownerId, ownerIpnsMailbox: mbx4.ipnsName, ownerHpkePublicKey: ownerHpke4, label: 'busy-check', scopes: ['chat'], releaseSourceUrl: 'https://example.invalid/mcp', baseUrl: 'https://afflom.github.io/VerdantUI/' });
  const writer = new O.VerdantIpnsMailboxClient({ routingUrl: ROUTER, fetchImpl, initialState: { schema: 'verdant/ipns-mailbox-state/1', keypair: mbx4, sequence: 0 } });
  const publish = (relayPayload, payloadKind, destinationKeyId) => writer.publishEnvelope(ownerId, { destinationKeyId, payloadKind, payload: { relayPayload } });
  const p4 = await ctx4.newPage();
  const b4 = async () => (await p4.innerText('body')).replace(/\s+/g, ' ');
  await p4.goto(url);
  await p4.fill('#verdant-helper-join-token', inv4.url);
  await p4.click('button[type=submit]');
  await until(() => records.has(inv4.payload.card.joinDropIpnsName), 30000);
  const drop = await O.verifyAndDecodeIpnsV2Record(inv4.payload.card.joinDropIpnsName, new Uint8Array(records.get(inv4.payload.card.joinDropIpnsName)));
  const jr = JSON.parse(new TextDecoder().decode(drop.embeddedBytes)).payload.relayPayload.helperJoinRequest;
  const authz = await O.createSignedHelperAuthorization({ ownerIdentity: ownerId, joinRequest: jr, revokedPrismIds: new Set() });
  await publish({ type: O.HELPER_AUTHORIZATION_SCHEMA, helperAuthorization: authz }, 'catalog-pin', jr.helperPrismId);
  for (let i = 0; i < 10; i += 1) {
    const chat = await O.sealChatPayload({ threadId: 'thr-busy0001', senderPrismId: ownerId.prismId, innerPayload: { type: 'verdant/thread-event/1', note: 'x'.repeat(5000) }, recipientHpkeKeys: { [ownerId.prismId]: ownerHpke4 } });
    await publish({ type: 'verdant/encrypted-chat/1', sealedChat: chat }, 'mls-ciphertext', 'thr-busy0001');
  }
  check('a helper on a busy owner mailbox links although its part cache never answers', await until(async () => (await b4()).includes(authz.grantId), 120000));
}

// A long owner history on a slow router: reading it takes several poll-cycle budgets. The walk keeps
// advancing, so the next cycle must not abandon and restart it (no storm of repeated reads), and the
// approval, 100+ messages back, must still link the helper.
{
  const records = new Map();
  const R = ROUTER + '/routing/v1/ipns/';
  const ctx5 = await browser.newContext();
  let gets = 0;
  await ctx5.route('**/*', async (route) => {
    const req = route.request(); const u = req.url();
    if (u.startsWith('http://localhost:')) return route.continue();
    if (!u.startsWith(R)) return route.abort();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const name = decodeURIComponent(u.slice(R.length).split('?')[0]);
    if (req.method() === 'PUT') { records.set(name, req.postDataBuffer()); return route.fulfill({ status: 200, headers: cors }); }
    gets += 1;
    await new Promise((r) => setTimeout(r, 120));
    const rec = records.get(name);
    return rec ? route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/vnd.ipfs.ipns-record' }, body: rec }) : route.fulfill({ status: 404, headers: cors, body: 'x' });
  });
  const fetchImpl = async (input, init) => {
    const name = decodeURIComponent(String(input).slice(R.length).split('?')[0]);
    if (init?.method === 'PUT') { records.set(name, Buffer.from(init.body)); return new Response(null, { status: 200 }); }
    const rec = records.get(name);
    return rec ? new Response(rec, { status: 200 }) : new Response('x', { status: 404 });
  };
  const mbx5 = await O.createEd25519IpnsKeypair();
  const hp5 = await O.PushEngine.x25519Generate();
  const ownerHpke5 = O.PushEngine.b64u(hp5.pk);
  const inv5 = await O.createHelperInviteLink({ ownerIdentity: ownerId, ownerIpnsMailbox: mbx5.ipnsName, ownerHpkePublicKey: ownerHpke5, label: 'slow-check', scopes: ['chat'], releaseSourceUrl: 'https://example.invalid/mcp', baseUrl: 'https://afflom.github.io/VerdantUI/' });
  const writer = new O.VerdantIpnsMailboxClient({ routingUrl: ROUTER, fetchImpl, initialState: { schema: 'verdant/ipns-mailbox-state/1', keypair: mbx5, sequence: 0 } });
  const publish = (relayPayload, payloadKind, destinationKeyId) => writer.publishEnvelope(ownerId, { destinationKeyId, payloadKind, payload: { relayPayload } });
  const p5 = await ctx5.newPage();
  const b5 = async () => (await p5.innerText('body')).replace(/\s+/g, ' ');
  await p5.goto(url);
  await p5.fill('#verdant-helper-join-token', inv5.url);
  await p5.click('button[type=submit]');
  await until(() => records.has(inv5.payload.card.joinDropIpnsName), 30000);
  const drop = await O.verifyAndDecodeIpnsV2Record(inv5.payload.card.joinDropIpnsName, new Uint8Array(records.get(inv5.payload.card.joinDropIpnsName)));
  const jr = JSON.parse(new TextDecoder().decode(drop.embeddedBytes)).payload.relayPayload.helperJoinRequest;
  const authz = await O.createSignedHelperAuthorization({ ownerIdentity: ownerId, joinRequest: jr, revokedPrismIds: new Set() });
  await publish({ type: O.HELPER_AUTHORIZATION_SCHEMA, helperAuthorization: authz }, 'catalog-pin', jr.helperPrismId);
  for (let i = 0; i < 110; i += 1) {
    const chat = await O.sealChatPayload({ threadId: 'thr-slow0001', senderPrismId: ownerId.prismId, innerPayload: { type: 'verdant/thread-event/1', note: 'x'.repeat(5000) }, recipientHpkeKeys: { [ownerId.prismId]: ownerHpke5 } });
    await publish({ type: 'verdant/encrypted-chat/1', sealedChat: chat }, 'mls-ciphertext', 'thr-slow0001');
  }
  check('a helper links through a 110-envelope owner history on a slow router', await until(async () => (await b5()).includes(authz.grantId), 400000));
  check(`the walk is not restarted by later cycles (${gets} router reads)`, gets < 110 * 8);
}
await browser.close(); server.close();
if (failures.length) { console.error(failures.join('; ')); process.exit(1); }
console.log('All stuck-join checks passed.');
