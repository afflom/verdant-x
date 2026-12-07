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
import { RUNTIME_PARAMS } from '../runtimeConfig';
import transportModel from '../../../model/transport-routes.json';

const IPNS_ROUTERS_BASE = transportModel.routes.find((r) => r.kind === 'delegated-routing' && r.operations.includes('ipns:write'))!.url;
const escapeRe = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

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

const ROUTER_GET = new RegExp(`^${escapeRe(IPNS_ROUTERS_BASE)}/routing/v1/ipns/([^?]+)(?:\\?.*)?$`);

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
      return runtime!.getSnapshot(s.weightsFramework);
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
    const ownerMailbox = new O.VerdantIpnsMailboxClient({ routingUrl: IPNS_ROUTERS_BASE, fetchImpl: loopbackFetch });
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
    // The owner publishes exactly as VerdantUI does: its own mailbox client (prev links as parts,
    // oversized payloads as parts, envelope/2 without a payload seq), writing through the router.
    const loopbackRW = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const m = ROUTER_GET.exec(String(input));
      if (m && init?.method === 'PUT') {
        const res = await putRecord(decodeURIComponent(m[1]), new Uint8Array(init.body as ArrayBuffer));
        return new Response(null, { status: res.status });
      }
      return loopbackFetch(input);
    }) as typeof fetch;
    const ownerWriter = new O.VerdantIpnsMailboxClient({
      routingUrl: IPNS_ROUTERS_BASE,
      fetchImpl: loopbackRW,
      initialState: { schema: 'verdant/ipns-mailbox-state/1', keypair: ownerMbx, sequence: 0 },
    });
    let ownerSeq = 0;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ownerPublish = async (relayPayload: any, payloadKind = 'catalog-pin') => {
      const destinationKeyId = payloadKind === 'catalog-pin'
        ? (relayPayload.helperAuthorization?.helperPrismId ?? relayPayload.helperRevocation?.targetPrismId)
        : relayPayload.sealedChat?.threadId;
      const res = await ownerWriter.publishEnvelope(ownerId, { destinationKeyId, payloadKind, payload: { relayPayload } });
      ownerSeq = res.seq;
    };
    // A busy owner: its mailbox already carries a large sealed message for a room the helper is not in,
    // so the approval that follows has a long prev locator, as on a real VerdantUI mailbox.
    {
      const others: Record<string, string> = { [ownerId.prismId]: ownerHpkeB64 };
      for (let i = 0; i < 10; i += 1) others[`prism:member${i}-0000000${i}`] = O.PushEngine.b64u((await O.PushEngine.x25519Generate()).pk);
      const busy = await O.sealChatPayload({ threadId: 'thr-elsewhere01', senderPrismId: ownerId.prismId, innerPayload: { type: 'verdant/thread-event/1', note: 'x'.repeat(6000) }, recipientHpkeKeys: others });
      await ownerPublish({ type: 'verdant/encrypted-chat/1', sealedChat: busy }, 'mls-ciphertext');
    }
    const authz = await O.createSignedHelperAuthorization({ ownerIdentity: ownerId, joinRequest: joinReq, revokedPrismIds: new Set() });
    await ownerPublish({ type: O.HELPER_AUTHORIZATION_SCHEMA, helperAuthorization: authz });
    // The owner keeps talking before the helper next polls (a busy VerdantUI user adds the helper
    // to rooms and chats on): the approval ends up many links back in the prev chain.
    {
      const room = { [ownerId.prismId]: ownerHpkeB64 };
      for (let i = 0; i < 20; i += 1) {
        const chat = await O.sealChatPayload({ threadId: 'thr-elsewhere02', senderPrismId: ownerId.prismId, innerPayload: { type: 'verdant/thread-event/1', note: `chatter ${i}` }, recipientHpkeKeys: room });
        await ownerPublish({ type: 'verdant/encrypted-chat/1', sealedChat: chat }, 'mls-ciphertext');
      }
    }
    await runtime.runPollCycle();
    check('helper becomes linked after owner approval, 20 messages back', snap().approvalStatus === 'linked' && snap().authorizationGrantId === authz.grantId, snap().approvalStatus);

    // 3. What is expected of a helper in a thread: the rules of model/helper-behavior.json (HB-1..HB-9),
    //    run with VerdantUI's own formats. Rosters name members by label and mailbox only (no keys);
    //    members' keys are in the signed profiles on their own mailboxes, as in VerdantUI.
    //    VerdantUI.Helper revocation_dominates_helper_access: a revoked helper stops.
    const THREAD = 'thr-selftest1';
    const GROUP = 'thr-selftest2';
    // A member: P-256 identity bound to its Prism ID, mailbox, HPKE key, mailbox writer.
    const makeMember = async (name: string) => {
      const k = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
      const pub = await crypto.subtle.exportKey('jwk', k.publicKey);
      const ident = {
        prismId: `prism:${name}-${(await sha256Hex(JSON.stringify({ x: pub.x, y: pub.y }))).slice(0, 8)}`,
        privateKeyJwk: await crypto.subtle.exportKey('jwk', k.privateKey),
        publicKeyJwk: { kty: 'EC', crv: 'P-256', x: pub.x, y: pub.y },
      };
      const mbx = await O.createEd25519IpnsKeypair();
      owned.add(mbx.ipnsName);
      const hp = await O.PushEngine.x25519Generate();
      const writer = new O.VerdantIpnsMailboxClient({
        routingUrl: IPNS_ROUTERS_BASE,
        fetchImpl: loopbackRW,
        initialState: { schema: 'verdant/ipns-mailbox-state/1', keypair: mbx, sequence: 0 },
      });
      return { ident, mbx, hpkeJwk: await crypto.subtle.exportKey('jwk', hp.sk), hpkeB64: O.PushEngine.b64u(hp.pk), writer };
    };
    type Member = Awaited<ReturnType<typeof makeMember>>;
    const publishProfile = async (m: Member, selfLabel: string) => {
      await m.writer.publishEnvelope(m.ident, {
        destinationKeyId: m.ident.prismId,
        payloadKind: 'catalog-pin',
        payload: { relayPayload: { type: 'verdant/substrate-profile/1', profile: {
          schema: 'verdant/substrate-profile/1', prismId: m.ident.prismId, label: selfLabel, kind: 'human',
          substrates: ['ipns-v2'], hpkePublicKey: m.hpkeB64, ipnsMailbox: m.mbx.ipnsName,
          publicKeyJwk: m.ident.publicKeyJwk, updatedAt: new Date().toISOString(),
        } } },
      });
    };
    const guestM = await makeMember('guest-selftest');
    const lateM = await makeMember('late-selftest');
    const guestId = guestM.ident.prismId;
    // The guest has published its profile, under a label of its own that the roster overrides (HB-2).
    await publishProfile(guestM, 'Guest Self Label');
    const keysOf: Record<string, string> = {
      [joinReq.helperPrismId]: helperHpke, [ownerId.prismId]: ownerHpkeB64, [guestId]: guestM.hpkeB64, [lateM.ident.prismId]: lateM.hpkeB64,
    };
    const rosters: Record<string, string[]> = {
      [THREAD]: [ownerId.prismId, joinReq.helperPrismId],
      [GROUP]: [ownerId.prismId, joinReq.helperPrismId, guestId],
    };
    const audience = (threadId: string): Record<string, string> =>
      Object.fromEntries(rosters[threadId].map((pid) => [pid, keysOf[pid]]));
    const sealFrom = async (senderPrismId: string, inner: unknown, threadId: string) => ({
      type: 'verdant/encrypted-chat/1',
      sealedChat: await O.sealChatPayload({ threadId, senderPrismId, innerPayload: inner, recipientHpkeKeys: audience(threadId) }),
    });
    const sealTo = (inner: unknown, threadId = THREAD) => sealFrom(ownerId.prismId, inner, threadId);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const signAs = async (ident: any, body: string, threadId = THREAD, kind = 'message', mlsEpoch = 1) => {
      const unsigned = { schema: 'verdant/thread-event/1', threadId, senderPrismId: ident.prismId, senderKind: 'human', kind, body, at: new Date().toISOString(), mlsEpoch };
      const digest = `blake3:${O.blake3(te.encode(O.jcs(unsigned)))}`;
      const key = await crypto.subtle.importKey('jwk', ident.privateKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
      const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(O.jcs({ ...unsigned, digest }))));
      return { ...unsigned, digest, id: `evt-${digest.slice(7, 19)}`, signatureHex: hex(sig), publicKeyJwk: ident.publicKeyJwk };
    };
    const signEvent = (body: string, threadId = THREAD) => signAs(ownerId, body, threadId);
    // VerdantUI StitchParticipant: prismId, kind, label, ipnsMailbox hint. No keys.
    const owner = { prismId: ownerId.prismId, label: 'owner', kind: 'human', ipnsMailbox: ownerMbx.ipnsName };
    const helper = { prismId: joinReq.helperPrismId, label: joinReq.label, kind: 'agent', ipnsMailbox: joinReq.helperIpnsMailbox };
    const guest = { prismId: guestId, label: 'guest', kind: 'human', ipnsMailbox: guestM.mbx.ipnsName };
    const late = { prismId: lateM.ident.prismId, label: 'late', kind: 'human', ipnsMailbox: lateM.mbx.ipnsName };
    for (const [id, title, participants] of [[THREAD, 'Self-test room', [owner, helper]], [GROUP, 'Self-test group', [owner, helper, guest]]] as const) {
      await ownerPublish(await sealTo({ type: 'verdant/thread-created/1', thread: { schema: 'verdant/universal-thread/1', id, title, mlsEpoch: 1, participants } }, id), 'mls-ciphertext');
      await runtime.runPollCycle();
    }
    check('helper joins a direct sealed thread', snap().joinedThreads.some((t) => t.title === 'Self-test room'));
    check('helper joins a group thread with a human guest', snap().joinedThreads.some((t) => t.title === 'Self-test group'));

    // Publishes one member's event and returns the helper's replies to it, opened by owner, guest and late member.
    const sendAs = async (m: { ident: { prismId: string } } | null, ev: { id: string }, threadId: string) => {
      const before = helperPuts().length;
      const t0 = performance.now();
      if (m && m.ident.prismId !== ownerId.prismId) {
        await (m as Member).writer.publishEnvelope((m as Member).ident, { destinationKeyId: threadId, payloadKind: 'mls-ciphertext', payload: { relayPayload: await sealFrom(m.ident.prismId, { type: 'verdant/thread-event/1', event: ev }, threadId) } });
      } else {
        await ownerPublish(await sealTo({ type: 'verdant/thread-event/1', event: ev }, threadId), 'mls-ciphertext');
      }
      for (let i = 0; i < 4 && helperPuts().length === before; i += 1) await runtime!.runPollCycle();
      const ms = performance.now() - t0;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const replies: Array<{ env: any; ownerView: any; guestView: any; lateView: any }> = [];
      for (const put of helperPuts().slice(before)) {
        const env = JSON.parse(td.decode(put.embedded));
        // Large replies travel as parts; resolve them the way VerdantUI does.
        const relay = env.payload?.relayPayload ?? (await ownerMailbox.resolveRelayPayloadOrKeep(env));
        const sealed = relay?.sealedChat;
        if (!sealed) continue;
        const ownerView = await O.openChatPayload({ sealed, recipientPrismIds: [ownerId.prismId], hpkePrivateJwk: ownerHpkeJwk });
        const guestView = await O.openChatPayload({ sealed, recipientPrismIds: [guestId], hpkePrivateJwk: guestM.hpkeJwk });
        const lateView = await O.openChatPayload({ sealed, recipientPrismIds: [lateM.ident.prismId], hpkePrivateJwk: lateM.hpkeJwk });
        if (ownerView?.event) replies.push({ env, ownerView, guestView, lateView });
      }
      return { ev, replies, ms };
    };
    const exchange = async (body: string, threadId: string) => sendAs(null, await signEvent(body, threadId), threadId);
    const conforms = async (label: string, r: Awaited<ReturnType<typeof exchange>>, threadId: string, addressee = 'owner') => {
      check(`${label}: exactly one reply (HB-7)`, r.replies.length === 1, `${r.replies.length}`);
      const reply = r.replies[0];
      if (!reply) return '';
      const e = reply.ownerView.event;
      check(`${label}: reply is in the same thread`, e.threadId === threadId);
      check(`${label}: reply addresses @${addressee} and names the message (HB-2)`, typeof e.body === 'string' && e.body.startsWith(`@${addressee} `) && e.body.includes(r.ev.id), e.body?.slice(0, 120));
      check(`${label}: reply is signed by the helper's joined key`, await verifySignedEvent(e, joinReq.helperPublicKeyJwk));
      check(`${label}: reply envelope verifies with VerdantUI`, (await O.verifyEnvelopeV2(reply.env)).ok);
      const read = await ownerPoll(joinReq.helperIpnsMailbox);
      check(`${label}: VerdantUI's poll loop reads the reply`, read.envelopes.some((x) => x.id === reply.env.id), read.refused.join(' | '));
      if (threadId === GROUP) check(`${label}: every keyed member can read the reply (HB-6)`, reply.guestView?.event?.id === e.id);
      check(`${label}: answered within the reply budget (HB-9)`, r.ms < RUNTIME_PARAMS.replyBudgetMs, `${Math.round(r.ms)} ms`);
      return e.body as string;
    };

    // HB-1: a roster notice is not a trigger, though it names the helper.
    const notice = await sendAs(null, await signAs(ownerId, `${joinReq.label} joined the thread (group · epoch 1).`, GROUP, 'frame-update'), GROUP);
    check('a "joined the thread" notice gets no reply (HB-1)', notice.replies.length === 0);

    const bodies: string[] = [];
    bodies.push(await conforms('direct "test"', await exchange(`@${joinReq.label} test`, THREAD), THREAD));
    bodies.push(await conforms('group "test"', await exchange(`@${joinReq.label} test`, GROUP), GROUP));
    const roll = await conforms('roll call', await exchange('roll call: everyone please report your status', GROUP), GROUP);
    check('roll call: reply gives the helper\'s Prism ID and advertises its availability (HB-3)', roll.includes(joinReq.helperPrismId) && /Available for work/.test(roll), roll.slice(0, 160));
    const question = await conforms('question', await exchange(`@${joinReq.label} what is your current work, which commit are you running, and what can you do?`, GROUP), GROUP);
    check('question: reply answers with its work, build commit and scopes (HB-4)', /Available for work/.test(question) && question.includes(__VERDANT_X_COMMIT__) && question.includes('propose-branch'), question.slice(0, 200));
    const unknown = await conforms('unanswerable question', await exchange(`@${joinReq.label} what is the weather in Lisbon?`, GROUP), GROUP);
    check('unanswerable question: reply says what it cannot answer (HB-4)', /can't answer that from my own state/.test(unknown), unknown.slice(0, 160));
    const strip = (b: string) => b.replace(/^@\S+ Re evt-[0-9a-f]+:/, '').replace(/[0-9]+/g, '#');
    check('test, roll call and question get different answers (HB-5)', new Set([bodies[1], roll, question].map(strip)).size === 3);
    const fromGuest = await sendAs(guestM, await signAs(guestM.ident, `@${joinReq.label} test`, GROUP), GROUP);
    await conforms('guest "test"', fromGuest, GROUP, 'guest');
    const chatter = await exchange('@guest are you joining the review at noon?', GROUP);
    check('chatter addressed to someone else gets no reply (HB-8)', chatter.replies.length === 0);

    // HB-6: a member added with no published profile gets the reply once its profile appears.
    rosters[GROUP] = [...rosters[GROUP], lateM.ident.prismId];
    await ownerPublish(await sealTo({ type: 'verdant/thread-updated/1', thread: { schema: 'verdant/universal-thread/1', id: GROUP, title: 'Self-test group', mlsEpoch: 2, participants: [owner, helper, guest, late] } }, GROUP), 'mls-ciphertext');
    await runtime.runPollCycle();
    const toLate = await sendAs(null, await signAs(ownerId, `@${joinReq.label} test`, GROUP, 'message', 2), GROUP);
    check('reply goes out at once to the keyed members while a key is missing (HB-6)', toLate.replies.length === 1 && Boolean(toLate.replies[0]?.guestView?.event) && !toLate.replies[0]?.lateView?.event);
    const lateBefore = helperPuts().length;
    await publishProfile(lateM, 'late');
    for (let i = 0; i < 4 && helperPuts().length === lateBefore; i += 1) await runtime.runPollCycle();
    let lateGot = false;
    for (const put of helperPuts().slice(lateBefore)) {
      const env = JSON.parse(td.decode(put.embedded));
      const relay = env.payload?.relayPayload ?? (await ownerMailbox.resolveRelayPayloadOrKeep(env));
      const view = relay?.sealedChat ? await O.openChatPayload({ sealed: relay.sealedChat, recipientPrismIds: [lateM.ident.prismId], hpkePrivateJwk: lateM.hpkeJwk }) : null;
      if (view?.event?.id === toLate.replies[0]?.ownerView?.event?.id) lateGot = true;
    }
    check('the same reply reaches the member once its profile is published (HB-6)', lateGot);
    rosters[GROUP] = rosters[GROUP].filter((pid) => pid !== lateM.ident.prismId);

    // 4. refusals: none of these may produce a reply
    const base = helperPuts().length;
    const settle = async () => { for (let i = 0; i < 3; i += 1) await runtime!.runPollCycle(); };
    const forged = { schema: 'verdant/thread-event/1', id: 'evt-forged000001', threadId: THREAD, senderPrismId: ownerId.prismId, senderKind: 'human', kind: 'message', body: 'test', at: new Date().toISOString(), mlsEpoch: 1 };
    await ownerPublish(await sealTo({ type: 'verdant/thread-event/1', event: forged }), 'mls-ciphertext');
    await settle();
    check('refuses an unsigned event claiming to be the owner', helperPuts().length === base);

    const ev2 = await signEvent('test');
    const env2 = await O.createSignedEnvelopeV2(ownerId, { deliveryClass: 'persistent', payloadKind: 'mls-ciphertext', destinationKeyId: joinReq.helperPrismId, payload: { relayPayload: await sealTo({ type: 'verdant/thread-event/1', event: ev2 }) } });
    const attacker = await O.createEd25519IpnsKeypair();
    store.set(ownerMbx.ipnsName, await O.createSignedIpnsV2Record({ privateKeyJwk: attacker.privateKeyJwk, value: `/ipfs/${O.encodeIdentityCidV1(te.encode(JSON.stringify(env2)))}`, sequence: ownerSeq + 1, v2Only: true }));
    await settle();
    check('refuses an IPNS record not signed by the mailbox key', helperPuts().length === base);

    const ev3 = await signEvent('test');
    const other = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const otherPriv = await crypto.subtle.exportKey('jwk', other.privateKey);
    const otherPub = await crypto.subtle.exportKey('jwk', other.publicKey);
    const env3 = await O.createSignedEnvelopeV2({ prismId: ownerId.prismId, privateKeyJwk: otherPriv, publicKeyJwk: { kty: 'EC', crv: 'P-256', x: otherPub.x, y: otherPub.y } }, { deliveryClass: 'persistent', payloadKind: 'mls-ciphertext', destinationKeyId: joinReq.helperPrismId, payload: { relayPayload: await sealTo({ type: 'verdant/thread-event/1', event: ev3 }) } });
    store.set(ownerMbx.ipnsName, await O.createSignedIpnsV2Record({ privateKeyJwk: ownerMbx.privateKeyJwk, value: `/ipfs/${O.encodeIdentityCidV1(te.encode(JSON.stringify(env3)))}`, sequence: ownerSeq + 2, v2Only: true }));
    await settle();
    check('refuses an owner envelope signed by a key other than the pinned one', helperPuts().length === base);

    // Revocation dominates: after the owner's signed revocation the helper stops answering.
    const revocation = await O.createSignedHelperRevocation({ ownerIdentity: ownerId, targetPrismId: joinReq.helperPrismId, targetIpnsMailbox: joinReq.helperIpnsMailbox, reason: 'self-test' });
    await ownerPublish({ type: 'verdant/helper-revocation/1', helperRevocation: revocation });
    await runtime.runPollCycle();
    check('owner revocation is applied', snap().approvalStatus === 'revoked', snap().approvalStatus);
    const afterRevoke = await exchange(`@${joinReq.label} test`, THREAD);
    check('a revoked helper does not answer', afterRevoke.replies.length === 0);

    // HS-3: the assistant's intelligence benchmark (fixtures) runs here, before production, never in the deployed app.
    {
      const { intelligenceValidator } = await import('../intelligenceValidator');
      const rep = intelligenceValidator.runFullAssessment();
      check('assistant intelligence benchmark passes (pre-production only)', rep.passedCases === rep.totalCases, `${rep.passedCases}/${rep.totalCases}`);
    }
    check('router never rejected a record the app published', rejected.length === 0, rejected.join(' | '));
  } catch (err) {
    check('self-test ran to completion', false, err instanceof Error ? err.message : String(err));
  }
  return finish();

  async function finish(): Promise<SelfTestReport> {
    setRouterFetchOverride(null);
    if (runtime) {
      try {
        await runtime.destroySandbox();
      } catch {
        // the throwaway database is only a leftover if this fails
      }
    }
    return { ok: checks.every((c) => c.ok), checks };
  }
}
