/* eslint-disable @typescript-eslint/no-explicit-any */
// Types for the generated VerdantUI oracle bundle: deliberately loose, it is the independent reference.
export const HELPER_AUTHORIZATION_SCHEMA: string;
export const HELPER_JOIN_REQUEST_SCHEMA: string;
export const PushEngine: { x25519Generate(): Promise<{ sk: CryptoKey; pk: Uint8Array }>; b64u(b: Uint8Array): string; [k: string]: any };
export function blake3(bytes: Uint8Array): string;
export function jcs(value: unknown): string;
export function createEd25519IpnsKeypair(): Promise<{ ipnsName: string; privateKeyJwk: JsonWebKey; [k: string]: any }>;
export function createHelperInviteLink(args: any): Promise<{ url: string; payload: any; record: any }>;
export function createSignedEnvelopeV2(identity: any, args: any): Promise<any>;
export function createSignedHelperAuthorization(args: any): Promise<any>;
export function createSignedHelperRevocation(args: any): Promise<any>;
export function createSignedIpnsV2Record(args: any): Promise<Uint8Array>;
export function encodeIdentityCidV1(bytes: Uint8Array): string;
export function openChatPayload(args: any): Promise<any>;
export function sealChatPayload(args: any): Promise<any>;
export function verifyAndDecodeIpnsV2Record(name: string, bytes: Uint8Array): Promise<any>;
export function verifyEnvelopeV2(env: any): Promise<{ ok: boolean; reason?: string }>;
export function verifyHelperJoinRequest(args: any): Promise<{ ok: boolean; reason?: string }>;
export class VerdantIpnsMailboxClient {
  constructor(opts?: { routingUrl?: string; fetchImpl?: typeof fetch; [k: string]: any });
  publishEnvelope(identity: any, params: any): Promise<{ seq: number; envelope: any }>;
  resolveRelayPayloadOrKeep(env: any): Promise<any>;
  pollPeerMailbox(name: string, opts?: { headOnly?: boolean; beforeMarkVerified?: (env: any) => Promise<void>; [k: string]: any }): Promise<{ headSeq: number; envelopes: any[]; refused: string[] }>;
}
