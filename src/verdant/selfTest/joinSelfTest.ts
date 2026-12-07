/**
 * In-app helper join self-test.
 *
 * Runs inside the Verdant runtime this app is. It plays the VerdantUI owner with VerdantUI's own
 * code (the generated oracle bundle) and the public IPNS router with an in-memory loopback, then
 * drives a throwaway sandboxed profile through the whole join: invite, join request, approval,
 * sealed thread, signed message, signed encrypted reply, and the refusals. Nothing leaves the page
 * and nothing it creates is kept: the loopback names are its own, the profile is not registered.
 */
import { parseAndVerifyHelperInviteToken } from '../helperOnboarding';
import { setRouterFetchOverride } from '../ipnsTransport';
import { profileSandboxManager } from '../profileManager';
import { SandboxedProfileRuntime } from '../profileRuntime';
import * as O from './verdantui-oracle.mjs';

export interface SelfTestCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly detail: string;
}
export interface SelfTestReport {
  readonly ok: boolean;
  readonly checks: readonly SelfTestCheck[];
}

const te = new TextEncoder();
const td = new TextDecoder();
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha256Hex = async (s: string) =>
  hex(new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(s))));

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const verifySignedEvent = async (ev: any, expectedJwk: { x?: string; y?: string }): Promise<boolean> => {
  if (!ev?.signatureHex || !ev.publicKeyJwk || ev.publicKeyJwk.x !== expectedJwk.x || ev.publicKeyJwk.y !== expectedJwk.y) return false;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { id: _i, digest, signatureHex, publicKeyJwk, ...unsigned } = ev;
  if (digest !== `blake3:${O.blake3(te.encode(O.jcs(unsigned)))}`) return false;
  const key = await crypto.subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: publicKeyJwk.x, y: publicKeyJwk.y }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  const sig = new Uint8Array((signatureHex.match(/../g) as string[]).map((h: string) => parseInt(h, 16)));
  return crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, sig, te.encode(O.jcs({ ...unsigned, digest })));
};

const ROUTER_GET = /^https:\/\/delegated-ipfs\.dev\/routing\/v1\/ipns\/([^?]+)(?:\?.*)?$/;

export async function runJoinSelfTest(onCheck?: (c: SelfTestCheck) => void): Promise<SelfTestReport> {
  const checks: SelfTestCheck[] = [];
  const check = (name: string, ok: boolean, detail = '') => {
    const c = { name, ok, detail };
    checks.push(c);
    onCheck?.(c);
  };

  const store = new Map<string, Uint8Array>();
  const owned = new Set<string>();
  const puts: Array<{ name: string; seq: number; embedded: Uint8Array }> = [];
  const rejected: string[] = [];
  let runtime: SandboxedProfileRuntime | null = null;

  try {
    // The owner: a VerdantUI identity, a mailbox, an HPKE key.
    const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const privJ = await crypto.subtle.exportKey('jwk', kp.privateKey);
    const pubJ = await crypto.subtle.exportKey('jwk', kp.publicKey);
    const fp = (await sha256Hex(JSON.stringify({ x: pubJ.x, y: pubJ.y }))).slice(0, 8);
    const ownerId = {
      prismId: `prism:owner-selftest-${fp}`,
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
      label: 'self-test-helper',
      scopes: ['chat', 'propose-branch'],
      releaseSourceUrl: 'https://example.invalid/mcp',
      baseUrl: 'https://afflom.github.io/VerdantUI/',
    });
    owned.add(ownerMbx.ipnsName);
    owned.add(invite.payload.card.joinDropIpnsName);

    // The router: answers only the self-test's own names; every other request goes to the network.
    setRouterFetchOverride(async (url, init) => {
      const m = ROUTER_GET.exec(url);
      if (!m || (init?.method ?? 'GET') !== 'GET') return null;
      const name = decodeURIComponent(m[1]);
      if (!owned.has(name)) return null;
      const rec = store.get(name);
      return rec
        ? new Response(rec.slice().buffer, { status: 200, headers: { 'content-type': 'application/vnd.ipfs.ipns-record' } })
        : new Response('not found', { status: 404 });
    });
    const putRecord = async (name: string, bytes: Uint8Array) => {
      const v = await O.verifyAndDecodeIpnsV2Record(name, bytes);
      if (!v.ok) {
        rejected.push(`${name.slice(0, 12)}: ${v.reason}`);
        return { ok: false, status: 422 };
      }
      store.set(name, bytes);
      owned.add(name);
      puts.push({ name, seq: v.sequence, embedded: v.embeddedBytes });
      return { ok: true, status: 200 };
    };

    // 1. join
    const parsed = parseAndVerifyHelperInviteToken(invite.url);
    check('helper accepts the VerdantUI invite link', parsed.ok, parsed.ok ? '' : parsed.reason);
    if (!parsed.ok) return finish();
    runtime = await SandboxedProfileRuntime.createFromInvite(parsed, { autoStartPolling: false, putRecord });
    const snap = () => {
      const s = profileSandboxManager.getSnapshot();
      return runtime!.getSnapshot(s.weightsFramework, s.modelDrift);
    };

    const dropPut = puts.find((p) => p.name === invite.payload.card.joinDropIpnsName);
    check('join request reaches the invite drop mailbox', Boolean(dropPut));
    if (!dropPut) return finish();
    const dropEnv = JSON.parse(td.decode(dropPut.embedded));
    const ev = await O.verifyEnvelopeV2(dropEnv);
    check('join envelope/2 verifies with VerdantUI', ev.ok, ev.reason ?? '');
    const joinReq = dropEnv.payload.relayPayload.helperJoinRequest;
    const jv = await O.verifyHelperJoinRequest({ request: joinReq, activeInvite: invite.record, revokedPrismIds: new Set() });
    check('join request verifies with VerdantUI', jv.ok, jv.reason ?? '');
    const bound = (await sha256Hex(JSON.stringify({ x: joinReq.helperPublicKeyJwk.x, y: joinReq.helperPublicKeyJwk.y }))).slice(0, 8);
    check('helper Prism ID binds its P-256 key', joinReq.helperPrismId.endsWith(bound));
    // Read it the way VerdantUI's own poll loop does (durable mailbox head, its own client).
    const loopbackFetch = (async (input: RequestInfo | URL) => {
      const m = ROUTER_GET.exec(String(input));
      const rec = m ? store.get(decodeURIComponent(m[1])) : undefined;
      return rec
        ? new Response(rec.slice().buffer, { status: 200, headers: { 'content-type': 'application/vnd.ipfs.ipns-record' } })
        : new Response('not found', { status: 404 });
    }) as typeof fetch;
    const ownerMailbox = new O.VerdantIpnsMailboxClient({ routingUrl: 'https://delegated-ipfs.dev', fetchImpl: loopbackFetch });
    const ownerPoll = (name: string) => ownerMailbox.pollPeerMailbox(name, { beforeMarkVerified: async () => {} });
    const dropRead = await ownerPoll(invite.payload.card.joinDropIpnsName);
    const dropReq = dropRead.envelopes[0]?.payload?.relayPayload?.helperJoinRequest;
    check('VerdantUI\'s poll loop reads the join request from the drop', Boolean(dropReq) && dropReq.requestId === joinReq.requestId, dropRead.refused.join(' | '));
    const helperPuts = () => puts.filter((p) => p.name === joinReq.helperIpnsMailbox);
    const profPut = helperPuts()[0];
    check('helper announces its profile on its own mailbox', Boolean(profPut));
    if (!profPut) return finish();
    const profEnv = JSON.parse(td.decode(profPut.embedded));
    check('profile envelope/2 verifies with VerdantUI', (await O.verifyEnvelopeV2(profEnv)).ok);
    const helperHpke = profEnv.payload.relayPayload.profile.hpkePublicKey;
    check('shows pending approval', /pending/.test(snap().approvalStatus), snap().approvalStatus);

    // 2. the owner approves
    let ownerSeq = 0;
    const ownerPublish = async (relayPayload: unknown, payloadKind = 'catalog-pin') => {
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
    await runtime.runPollCycle();
    check('helper becomes linked after owner approval', snap().approvalStatus === 'linked' && snap().authorizationGrantId === authz.grantId, snap().approvalStatus);

    // 3. sealed thread, signed message, signed encrypted reply
    const THREAD = 'thr-selftest1';
    const sealTo = async (inner: unknown) => ({
      type: 'verdant/encrypted-chat/1',
      sealedChat: await O.sealChatPayload({
        threadId: THREAD, senderPrismId: ownerId.prismId, innerPayload: inner,
        recipientHpkeKeys: { [joinReq.helperPrismId]: helperHpke, [ownerId.prismId]: ownerHpkeB64 },
      }),
    });
    const signEvent = async (body: string) => {
      const unsigned = { schema: 'verdant/thread-event/1', threadId: THREAD, senderPrismId: ownerId.prismId, senderKind: 'human', kind: 'message', body, at: new Date().toISOString(), mlsEpoch: 1 };
      const digest = `blake3:${O.blake3(te.encode(O.jcs(unsigned)))}`;
      const key = await crypto.subtle.importKey('jwk', ownerId.privateKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
      const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(O.jcs({ ...unsigned, digest }))));
      return { ...unsigned, digest, id: `evt-${digest.slice(7, 19)}`, signatureHex: hex(sig), publicKeyJwk: ownerId.publicKeyJwk };
    };
    await ownerPublish(await sealTo({
      type: 'verdant/thread-created/1',
      thread: { id: THREAD, title: 'Self-test room', mlsEpoch: 1, participants: [
        { prismId: ownerId.prismId, label: 'owner', kind: 'human', ipnsMailbox: ownerMbx.ipnsName, hpkePublicKey: ownerHpkeB64 },
        { prismId: joinReq.helperPrismId, label: joinReq.label, kind: 'agent', ipnsMailbox: joinReq.helperIpnsMailbox, hpkePublicKey: helperHpke },
      ] },
    }), 'mls-ciphertext');
    await runtime.runPollCycle();
    check('helper joins the sealed thread', snap().joinedThreads.some((t) => t.title === 'Self-test room'));

    const msg = await signEvent('test');
    const before = helperPuts().length;
    await ownerPublish(await sealTo({ type: 'verdant/thread-event/1', event: msg }), 'mls-ciphertext');
    for (let i = 0; i < 4 && helperPuts().length === before; i += 1) await runtime.runPollCycle();
    const reply = helperPuts().slice(before).pop();
    check('helper answers the "test" handshake in the thread', Boolean(reply));
    if (reply) {
      const replyEnv = JSON.parse(td.decode(reply.embedded));
      check('reply envelope/2 verifies with VerdantUI', (await O.verifyEnvelopeV2(replyEnv)).ok);
      const inner = await O.openChatPayload({ sealed: replyEnv.payload.relayPayload.sealedChat, recipientPrismIds: [ownerId.prismId], hpkePrivateJwk: ownerHpkeJwk });
      const replyRead = await ownerPoll(joinReq.helperIpnsMailbox);
      check('VerdantUI\'s poll loop reads the reply from the helper mailbox', replyRead.envelopes.some((e) => e.id === replyEnv.id), replyRead.refused.join(' | '));
      check('owner decrypts "test received" in the same thread', inner?.event?.body === 'test received' && inner?.event?.threadId === THREAD, inner?.event?.body ?? '');
      check('"test received" is signed by the helper\'s joined key', await verifySignedEvent(inner?.event, joinReq.helperPublicKeyJwk));
    }

    // 4. refusals: none of these may produce a reply
    const base = helperPuts().length;
    const settle = async () => { for (let i = 0; i < 3; i += 1) await runtime!.runPollCycle(); };
    const forged = { schema: 'verdant/thread-event/1', id: 'evt-forged000001', threadId: THREAD, senderPrismId: ownerId.prismId, senderKind: 'human', kind: 'message', body: 'test', at: new Date().toISOString(), mlsEpoch: 1 };
    await ownerPublish(await sealTo({ type: 'verdant/thread-event/1', event: forged }), 'mls-ciphertext');
    await settle();
    check('refuses an unsigned event claiming to be the owner', helperPuts().length === base);

    const ev2 = await signEvent('test');
    const env2 = await O.createSignedEnvelopeV2(ownerId, { deliveryClass: 'persistent', payloadKind: 'mls-ciphertext', destinationKeyId: joinReq.helperPrismId, payload: { seq: 99, relayPayload: await sealTo({ type: 'verdant/thread-event/1', event: ev2 }) } });
    const attacker = await O.createEd25519IpnsKeypair();
    store.set(ownerMbx.ipnsName, await O.createSignedIpnsV2Record({ privateKeyJwk: attacker.privateKeyJwk, value: `/ipfs/${O.encodeIdentityCidV1(te.encode(JSON.stringify(env2)))}`, sequence: 99, v2Only: true }));
    await settle();
    check('refuses an IPNS record not signed by the mailbox key', helperPuts().length === base);

    const ev3 = await signEvent('test');
    const other = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const otherPriv = await crypto.subtle.exportKey('jwk', other.privateKey);
    const otherPub = await crypto.subtle.exportKey('jwk', other.publicKey);
    const env3 = await O.createSignedEnvelopeV2({ prismId: ownerId.prismId, privateKeyJwk: otherPriv, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: otherPub.x, y: otherPub.y } }, { deliveryClass: 'persistent', payloadKind: 'mls-ciphertext', destinationKeyId: joinReq.helperPrismId, payload: { seq: 100, relayPayload: await sealTo({ type: 'verdant/thread-event/1', event: ev3 }) } });
    store.set(ownerMbx.ipnsName, await O.createSignedIpnsV2Record({ privateKeyJwk: ownerMbx.privateKeyJwk, value: `/ipfs/${O.encodeIdentityCidV1(te.encode(JSON.stringify(env3)))}`, sequence: 100, v2Only: true }));
    await settle();
    check('refuses an owner envelope signed by a key other than the pinned one', helperPuts().length === base);

    check('router never rejected a record the app published', rejected.length === 0, rejected.join(' | '));
  } catch (err) {
    check('self-test ran to completion', false, err instanceof Error ? err.message : String(err));
  }
  return finish();

  async function finish(): Promise<SelfTestReport> {
    setRouterFetchOverride(null);
    if (runtime) {
      runtime.dispose();
      try {
        const name = runtime.getSnapshot(
          profileSandboxManager.getSnapshot().weightsFramework,
          profileSandboxManager.getSnapshot().modelDrift,
        ).sandboxDbName;
        indexedDB.deleteDatabase(name);
      } catch {
        // the throwaway database is only a leftover if this fails
      }
    }
    return { ok: checks.every((c) => c.ok), checks };
  }
}
