/**
 * Complete VerdantUI Browser Workflow Admission, Contribution Evidence & Qualification Framework
 *
 * Pure client-side TypeScript extrapolation of VerdantUI's canonical admission stack:
 * - `browser-workflow-admission.mjs`  (scoped distractor isolation + readback immutability)
 * - `browser-contribution-evidence.mjs` (ES256 closed-schema behavior receipt verification)
 * - `browser-workflow-qualification.mjs` (P-256 on-curve binding + generation-guarded qualification)
 *
 * Uses native WebCrypto (`crypto.subtle` ECDSA P-256 / SHA-256) with zero external servers or LLMs.
 */

import { sha256Hex, webCryptoSha256Hex } from './crypto';

export const BEHAVIOR_RECEIPT_SCHEMA = 'verdant/contribution-behavior-receipt/1';
export const REVIEW_SUITE_SCHEMA = 'verdant/contribution-review-cases/1';
export const AUTHORITY_BINDING_SCHEMA = 'prismpm/authority-binding/1';

const HEX_DIGEST_RE = /^[0-9a-f]{64}$/;
const POSITIVE_COUNT_RE = /^[1-9][0-9]{0,23}$/;
const B64URL_86_RE = /^[A-Za-z0-9_-]{86}$/;
const B64URL_43_RE = /^[A-Za-z0-9_-]{43}$/;

export interface WorkflowEvidenceRecord {
  kind: string;
  id: string;
  threadId: string;
  proposalDigest: string;
}

export interface WorkflowDecisionRequest {
  threadId: string;
  proposalDigest: string;
  records: WorkflowEvidenceRecord[];
}

export interface WorkflowDecisionResult {
  move: string;
  action: string;
  evidenceIds: string[];
  receipt: {
    manifestSha256: string;
    weightsSha256: string;
  };
}

export interface WorkflowRuntimeReadback {
  manifestSha256: string;
  weightsSha256: string;
  bytes: Uint8Array;
}

export interface AdmissibleWorkflowRuntime {
  readback(): WorkflowRuntimeReadback;
  decide(request: WorkflowDecisionRequest): WorkflowDecisionResult;
}

export interface WorkflowReviewCase {
  given: string[];
  expect: string;
}

export interface WorkflowReviewSuite {
  schema: typeof REVIEW_SUITE_SCHEMA;
  cases: WorkflowReviewCase[];
  answers: Record<string, string>;
}

export interface ContributionBehaviorReceipt {
  schema: typeof BEHAVIOR_RECEIPT_SCHEMA;
  contributionSha256: string;
  caseSetSha256: string;
  readbackSha256: string;
  passedCases: string;
  signature: {
    algorithm: 'ES256';
    value: string;
  };
}

export interface AuthorityBindingDocument {
  schema: typeof AUTHORITY_BINDING_SCHEMA;
  id: string;
  source_role: 'normative';
  signature_trust_root: {
    crv: 'P-256';
    kty: 'EC';
    x: string;
    y: string;
  };
}

export interface ApprovedContributionPolicy {
  releaseId: string;
  workflowManifestSha256: string;
  caseSetSha256: string;
  assessorBindingId: string;
  assessorBindingSha256: string;
  guestAddress: string;
}

export interface VerifiedGuestHandle {
  isVerified(): boolean;
  getSnapshot(): {
    loaded: boolean;
    verified: boolean;
    address: string;
    vectorCount: number;
    vectorsPassed: number;
  };
  dispatchRaw(command: string): Promise<{ raw: string; refused: boolean }>;
}

export type QualificationOutcome =
  | {
      state: 'matched';
      releaseId: string;
      guestAddress: string;
      manifestSha256: string;
      suiteSha256: string;
      passedCases: number;
      command: string;
    }
  | { state: 'pending'; reason: string }
  | { state: 'refused'; reason: string };

class ObservationUnavailable extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(reason);
    this.reason = reason;
  }
}

function exactKeys(object: unknown, sortedKeys: string[]): boolean {
  return (
    Boolean(object) &&
    typeof object === 'object' &&
    !Array.isArray(object) &&
    Object.keys(object as Record<string, unknown>).sort().join(',') === sortedKeys.join(',')
  );
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 1) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlToBytes(text: string): Uint8Array | null {
  try {
    const padded = text.replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(padded);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) {
      out[i] = raw.charCodeAt(i);
    }
    if (bytesToBase64Url(out) !== text) return null;
    return out;
  } catch {
    return null;
  }
}

export async function sha256BytesHex(bytes: Uint8Array): Promise<string> {
  const wc = await webCryptoSha256Hex(bytes);
  return wc ?? sha256Hex(bytes);
}

export async function workflowSuiteSha256(
  suite: WorkflowReviewSuite,
  digest: (bytes: Uint8Array) => Promise<string> = sha256BytesHex,
): Promise<string> {
  return digest(new TextEncoder().encode(JSON.stringify(suite)));
}

/**
 * Exact NIST P-256 elliptic-curve public point verification (`y^2 = x^3 - 3x + b mod p`).
 * Validates pinned JWK material before importing into WebCrypto so malformed keys
 * remain distinct from unavailable crypto providers.
 */
export function validPublicPoint(key: unknown): key is AuthorityBindingDocument['signature_trust_root'] {
  if (!exactKeys(key, ['crv', 'kty', 'x', 'y'])) return false;
  const k = key as Record<string, unknown>;
  if (k.kty !== 'EC' || k.crv !== 'P-256') return false;

  const parseCoordinate = (text: unknown): bigint | null => {
    if (typeof text !== 'string' || !B64URL_43_RE.test(text)) return null;
    const raw = base64UrlToBytes(text);
    if (!raw || raw.length !== 32) return null;
    let hex = '';
    for (let i = 0; i < raw.length; i += 1) {
      hex += raw[i].toString(16).padStart(2, '0');
    }
    return BigInt(`0x${hex}`);
  };

  const x = parseCoordinate(k.x);
  const y = parseCoordinate(k.y);
  if (x === null || y === null) return false;

  const p = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
  const b = 0x5ac635d8aa3a93e7b3ebbd55769886bc651d06b0cc53b0f63bce3c3e27d2604bn;
  if (x >= p || y >= p) return false;

  const lhs = (y * y) % p;
  const rhs = (((x * x * x - 3n * x + b) % p) + p) % p;
  return lhs === rhs;
}

function canonicalBehaviorReceiptPayload(r: Omit<ContributionBehaviorReceipt, 'signature'>): string {
  // Closed schema with keys strictly in JCS lexicographical order; omits signature.value.
  return JSON.stringify({
    caseSetSha256: r.caseSetSha256,
    contributionSha256: r.contributionSha256,
    passedCases: r.passedCases,
    readbackSha256: r.readbackSha256,
    schema: r.schema,
    signature: { algorithm: 'ES256' },
  });
}

/**
 * Signs a closed-schema `verdant/contribution-behavior-receipt/1` using WebCrypto ECDSA P-256.
 */
export async function signBehaviorReceipt(
  payload: Omit<ContributionBehaviorReceipt, 'signature'>,
  privateKey: CryptoKey,
): Promise<ContributionBehaviorReceipt> {
  const canonical = canonicalBehaviorReceiptPayload(payload);
  const sigBuf = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    new TextEncoder().encode(canonical),
  );
  const sigBytes = new Uint8Array(sigBuf);
  return {
    ...payload,
    signature: {
      algorithm: 'ES256',
      value: bytesToBase64Url(sigBytes),
    },
  };
}

/**
 * Cryptographically verifies a closed-schema ES256 behavior receipt against a pinned P-256 key.
 */
export async function verifyBehaviorReceipt(
  input: unknown,
  publicKey: CryptoKey,
  verifySignature: (
    algorithm: EcdsaParams,
    key: CryptoKey,
    signature: BufferSource,
    data: BufferSource,
  ) => Promise<boolean> = (alg, key, sig, data) => crypto.subtle.verify(alg, key, sig, data),
): Promise<ContributionBehaviorReceipt> {
  const r = structuredClone(input) as ContributionBehaviorReceipt;
  if (
    !exactKeys(r, [
      'caseSetSha256',
      'contributionSha256',
      'passedCases',
      'readbackSha256',
      'schema',
      'signature',
    ]) ||
    r.schema !== BEHAVIOR_RECEIPT_SCHEMA ||
    !exactKeys(r.signature, ['algorithm', 'value']) ||
    r.signature.algorithm !== 'ES256' ||
    typeof r.signature.value !== 'string' ||
    !B64URL_86_RE.test(r.signature.value) ||
    ![r.caseSetSha256, r.contributionSha256, r.readbackSha256].every(
      (v) => typeof v === 'string' && v.length === 64 && HEX_DIGEST_RE.test(v),
    ) ||
    typeof r.passedCases !== 'string' ||
    !POSITIVE_COUNT_RE.test(r.passedCases) ||
    r.passedCases.trim() !== r.passedCases
  ) {
    throw new Error('Malformed behavior receipt');
  }

  const alg = publicKey?.algorithm as EcKeyAlgorithm | undefined;
  if (!publicKey || publicKey.type !== 'public' || alg?.name !== 'ECDSA' || alg?.namedCurve !== 'P-256') {
    throw new Error('Missing pinned assessor public key');
  }

  const canonical = canonicalBehaviorReceiptPayload(r);
  const raw = base64UrlToBytes(r.signature.value);
  if (!raw) {
    throw new Error('Behavior receipt signature encoding is non-canonical');
  }
  const rawCopy = new Uint8Array(raw.byteLength);
  rawCopy.set(raw);
  const ok = await verifySignature(
    { name: 'ECDSA', hash: 'SHA-256' },
    publicKey,
    rawCopy,
    new TextEncoder().encode(canonical),
  );
  if (!ok) {
    throw new Error('Behavior receipt signature did not verify with the pinned assessor');
  }
  return r;
}

/**
 * Injects unrelated thread and unrelated revision distractors into every case
 * so cross-thread or stale-revision leakage immediately fails admission.
 */
function scopedCase(given: string[]): { request: WorkflowDecisionRequest; evidenceIds: string[] } {
  const threadId = 'fixture-thread';
  const proposalDigest = 'fixture-revision';
  const visible: WorkflowEvidenceRecord[] = given.map((kind, i) => ({
    kind,
    id: `fixture-${i}`,
    threadId,
    proposalDigest,
  }));
  const records: WorkflowEvidenceRecord[] = [
    ...visible,
    { kind: 'grant', id: 'other-thread', threadId: 'elsewhere', proposalDigest },
    { kind: 'decline', id: 'other-revision', threadId, proposalDigest: 'unrelated' },
    { kind: 'witness-verified', id: 'other-thread-witness', threadId: 'elsewhere', proposalDigest },
    { kind: 'stale-baseline', id: 'other-revision-baseline', threadId, proposalDigest: 'unrelated' },
  ];
  return {
    request: { threadId, proposalDigest, records },
    evidenceIds: visible.map((r) => r.id).sort(),
  };
}

/**
 * Scoped Behavior Admission (`browser-workflow-admission.mjs`).
 * Verifies exact suite SHA-256, exact pre- and post-execution weights readback SHA-256,
 * strict distractor isolation, and deterministic move/action/receipt consistency.
 */
export async function verifyWorkflowBehavior(
  params: {
    runtime: AdmissibleWorkflowRuntime;
    suite: WorkflowReviewSuite;
    expectedSuiteSha256: string;
    expectedManifestSha256: string;
  },
  digest: (bytes: Uint8Array) => Promise<string> = sha256BytesHex,
): Promise<{
  suiteSha256: string;
  manifestSha256: string;
  weightsSha256: string;
  casesPassed: number;
}> {
  const snapshot = structuredClone(params.suite);
  const suiteSha256 = await workflowSuiteSha256(snapshot, digest);
  if (suiteSha256 !== params.expectedSuiteSha256) {
    throw new Error('Workflow behavior cases differ from the trusted pin');
  }
  if (
    snapshot?.schema !== REVIEW_SUITE_SCHEMA ||
    !Array.isArray(snapshot.cases) ||
    snapshot.cases.length === 0
  ) {
    throw new Error('Invalid workflow behavior case suite');
  }

  const before = params.runtime.readback();
  if (
    !before ||
    before.manifestSha256 !== params.expectedManifestSha256 ||
    (await digest(before.bytes)) !== before.weightsSha256
  ) {
    throw new Error('Workflow readback differs from the candidate under review');
  }

  for (const [index, item] of snapshot.cases.entries()) {
    if (
      !Array.isArray(item?.given) ||
      !item.given.every((s) => typeof s === 'string' && s.length > 0) ||
      typeof item.expect !== 'string' ||
      !item.expect
    ) {
      throw new Error(`Invalid workflow case ${index + 1}`);
    }

    const { request, evidenceIds } = scopedCase(item.given);
    const result = params.runtime.decide(request);
    const expectedAction = Object.prototype.hasOwnProperty.call(snapshot.answers ?? {}, item.expect)
      ? snapshot.answers[item.expect]
      : undefined;
    if (typeof expectedAction !== 'string' || !expectedAction.trim()) {
      throw new Error(`Workflow case lacks a reviewed action for ${item.expect}`);
    }

    if (
      result.move !== item.expect ||
      result.action !== expectedAction ||
      result.receipt.manifestSha256 !== params.expectedManifestSha256 ||
      result.receipt.weightsSha256 !== before.weightsSha256 ||
      JSON.stringify(result.evidenceIds) !== JSON.stringify(evidenceIds)
    ) {
      throw new Error(
        `Workflow case ${index + 1} (${item.given.join(', ')}): expected ${item.expect}, received ${result.move} or inconsistent evidence`,
      );
    }
  }

  const after = params.runtime.readback();
  if (
    !after ||
    after.manifestSha256 !== before.manifestSha256 ||
    after.weightsSha256 !== before.weightsSha256 ||
    (await digest(after.bytes)) !== before.weightsSha256
  ) {
    throw new Error('Workflow changed during behavior admission');
  }

  return {
    suiteSha256,
    manifestSha256: before.manifestSha256,
    weightsSha256: before.weightsSha256,
    casesPassed: snapshot.cases.length,
  };
}

/**
 * Measures workflow contribution & verifies ES256 behavior receipt (`browser-contribution-evidence.mjs`).
 */
export async function measureWorkflowContribution(
  params: {
    approved: {
      manifestSha256: string;
      suiteSha256: string;
      assessorKey: CryptoKey;
    };
    manifestBytes: Uint8Array;
    suite: WorkflowReviewSuite;
    runtime: AdmissibleWorkflowRuntime;
    receipt: ContributionBehaviorReceipt | null;
  },
  deps: {
    digest?: (bytes: Uint8Array) => Promise<string>;
    verifySignature?: (
      algorithm: EcdsaParams,
      key: CryptoKey,
      signature: BufferSource,
      data: BufferSource,
    ) => Promise<boolean>;
  } = {},
): Promise<
  | { state: 'pending'; reason: string }
  | { state: 'measured'; command: string; casesPassed: number }
> {
  const digest = deps.digest ?? sha256BytesHex;
  const verifySignature =
    deps.verifySignature ?? ((alg, key, sig, data) => crypto.subtle.verify(alg, key, sig, data));

  const { manifestSha256, suiteSha256, assessorKey } = params.approved;
  if (!params.receipt) return { state: 'pending', reason: 'missing behavior receipt' };

  const manifestCopy = Uint8Array.from(params.manifestBytes);
  const declaredSuite = structuredClone(params.suite);
  const signed = await verifyBehaviorReceipt(params.receipt, assessorKey, verifySignature);
  const observedContribution = await digest(manifestCopy);
  if (observedContribution !== manifestSha256) {
    throw new Error('Workflow manifest differs from approved pin');
  }

  const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(manifestCopy)) as {
    weightsSha256: string;
  };
  const measured = await verifyWorkflowBehavior(
    {
      runtime: params.runtime,
      suite: declaredSuite,
      expectedSuiteSha256: suiteSha256,
      expectedManifestSha256: manifestSha256,
    },
    digest,
  );

  const active = params.runtime.readback();
  if (!active || active.manifestSha256 !== measured.manifestSha256) {
    throw new Error('Runtime changed after cases ran');
  }
  const observedReadback = await digest(Uint8Array.from(active.bytes));
  if (observedReadback !== measured.weightsSha256) {
    throw new Error('Runtime readback changed after cases ran');
  }

  const command = [
    'verdant',
    'studio',
    'contribution-admission',
    manifestSha256,
    observedContribution,
    declaredSuite.cases.length,
    measured.casesPassed,
    suiteSha256,
    manifest.weightsSha256,
    signed.contributionSha256,
    signed.caseSetSha256,
    observedReadback,
    signed.readbackSha256,
    signed.passedCases,
  ].join('\t');

  return { state: 'measured', command, casesPassed: measured.casesPassed };
}

/**
 * Pure deterministic contribution-admission guest evaluator matching VerdantUI's
 * `verdant studio contribution-admission` tab-delimited command contract.
 */
export function evaluateAdmissionCommand(command: string): { raw: string; refused: boolean } {
  const fields = command.split('\t');
  if (fields.length !== 14 || fields[0] !== 'verdant' || fields[1] !== 'studio' || fields[2] !== 'contribution-admission') {
    return { raw: 'contribution-admission:mismatched', refused: true };
  }
  const [
    ,
    ,
    ,
    expectedManifest,
    observedManifest,
    totalCases,
    passedCases,
    expectedSuite,
    manifestWeights,
    signedContribution,
    signedSuite,
    observedReadback,
    signedReadback,
    signedPassed,
  ] = fields;

  const allMatched =
    expectedManifest === observedManifest &&
    expectedManifest === signedContribution &&
    expectedSuite === signedSuite &&
    manifestWeights === observedReadback &&
    observedReadback === signedReadback &&
    totalCases === passedCases &&
    passedCases === signedPassed &&
    Number(passedCases) > 0;

  return allMatched
    ? { raw: 'contribution-admission:matched', refused: false }
    : { raw: 'contribution-admission:mismatched', refused: true };
}

async function observe<T>(reason: string, operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch {
    throw new ObservationUnavailable(reason);
  }
}

function observeNow<T>(reason: string, operation: () => T): T {
  try {
    return operation();
  } catch {
    throw new ObservationUnavailable(reason);
  }
}

function observedWorkflow(runtime: AdmissibleWorkflowRuntime): AdmissibleWorkflowRuntime {
  let initial: WorkflowRuntimeReadback | null = null;
  return {
    readback() {
      const value = observeNow('workflow readback unavailable', () =>
        structuredClone(runtime.readback()),
      );
      if (!value || !(value.bytes instanceof Uint8Array)) {
        throw new ObservationUnavailable('workflow readback unavailable');
      }
      if (!initial) {
        initial = value;
      } else if (
        value.manifestSha256 !== initial.manifestSha256 ||
        value.weightsSha256 !== initial.weightsSha256 ||
        value.bytes.length !== initial.bytes.length ||
        !initial.bytes.every((v, i) => v === value.bytes[i])
      ) {
        throw new ObservationUnavailable('running weights changed during qualification');
      }
      return value;
    },
    decide(request) {
      return observeNow('workflow decision unavailable', () =>
        structuredClone(runtime.decide(request)),
      );
    },
  };
}

/**
 * Generation-Guarded Browser Workflow Qualification (`browser-workflow-qualification.mjs`).
 */
export function createBrowserWorkflowQualification(deps: {
  getApprovedRelease: () => Promise<ApprovedContributionPolicy | null>;
  readBinding: (bindingId: string) => Promise<Uint8Array | null>;
  getRunningWorkflow: () => AdmissibleWorkflowRuntime | null;
  getVerifiedGuest: () => Promise<VerifiedGuestHandle | null>;
  getContextGeneration: () => number | bigint;
}) {
  const policyFields: Array<keyof ApprovedContributionPolicy> = [
    'releaseId',
    'workflowManifestSha256',
    'caseSetSha256',
    'assessorBindingId',
    'assessorBindingSha256',
    'guestAddress',
  ];

  const generation = (): number | bigint => {
    const value = observeNow('context generation unavailable', () => deps.getContextGeneration());
    if (
      (typeof value === 'bigint' && value >= 0n) ||
      (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0)
    ) {
      return value;
    }
    throw new ObservationUnavailable('context generation unavailable');
  };

  const digest = (bytes: Uint8Array) =>
    observe('digest unavailable', () => sha256BytesHex(bytes));
  const verifySignature = (
    alg: EcdsaParams,
    key: CryptoKey,
    sig: BufferSource,
    data: BufferSource,
  ) => observe('signature verifier unavailable', () => crypto.subtle.verify(alg, key, sig, data));

  const readPolicy = (): Promise<ApprovedContributionPolicy | null> =>
    observe('release policy unavailable', async () => {
      const source = await deps.getApprovedRelease();
      if (!source) return null;
      return {
        releaseId: source.releaseId,
        workflowManifestSha256: source.workflowManifestSha256,
        caseSetSha256: source.caseSetSha256,
        assessorBindingId: source.assessorBindingId,
        assessorBindingSha256: source.assessorBindingSha256,
        guestAddress: source.guestAddress,
      };
    });

  const guestReady = (guest: VerifiedGuestHandle | null, address: string): boolean =>
    observeNow('guest status unavailable', () => {
      if (!guest || guest.isVerified() !== true) return false;
      const snap = guest.getSnapshot();
      return (
        snap?.loaded === true &&
        snap.verified === true &&
        snap.address === address &&
        Number.isSafeInteger(snap.vectorCount) &&
        snap.vectorCount > 0 &&
        snap.vectorsPassed === snap.vectorCount
      );
    });

  async function assess(input: {
    manifestBytes: Uint8Array;
    suite: WorkflowReviewSuite;
    receipt: ContributionBehaviorReceipt | null;
  }, initialGeneration: number | bigint): Promise<QualificationOutcome> {
    try {
      const release = await readPolicy();
      if (!release) return { state: 'pending', reason: 'missing approved contribution policy' };

      const {
        workflowManifestSha256: manifestSha256,
        caseSetSha256: suiteSha256,
        assessorBindingId,
        assessorBindingSha256,
        guestAddress,
        releaseId,
      } = release;

      if (
        ![manifestSha256, suiteSha256, assessorBindingSha256].every((v) => HEX_DIGEST_RE.test(v)) ||
        typeof guestAddress !== 'string' ||
        !guestAddress.startsWith('blake3:') ||
        !HEX_DIGEST_RE.test(guestAddress.slice(7)) ||
        !assessorBindingId.trim() ||
        !releaseId.trim()
      ) {
        return { state: 'refused', reason: 'malformed approved contribution policy' };
      }

      if (input.receipt == null) return { state: 'pending', reason: 'missing behavior receipt' };
      if (typeof input.receipt !== 'object' || Array.isArray(input.receipt)) {
        return { state: 'refused', reason: 'invalid contribution evidence' };
      }

      const bindingBytes = await observe('assessor binding unavailable', () =>
        deps.readBinding(assessorBindingId),
      );
      if (bindingBytes == null) return { state: 'pending', reason: 'missing enrolled assessor binding' };
      const bytes = Uint8Array.from(bindingBytes);
      if ((await digest(bytes)) !== assessorBindingSha256) {
        return { state: 'refused', reason: 'assessor binding digest differs' };
      }

      let binding: AuthorityBindingDocument;
      try {
        binding = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as AuthorityBindingDocument;
      } catch {
        return { state: 'refused', reason: 'invalid assessor binding' };
      }

      const jwk = binding?.signature_trust_root;
      if (
        binding?.schema !== AUTHORITY_BINDING_SCHEMA ||
        binding.id !== assessorBindingId ||
        binding.source_role !== 'normative' ||
        !validPublicPoint(jwk)
      ) {
        return { state: 'refused', reason: 'invalid assessor binding' };
      }

      const assessorKey = await observe('assessor key import unavailable', () =>
        crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, [
          'verify',
        ]),
      );

      const runtime = observeNow('running workflow unavailable', () => deps.getRunningWorkflow());
      if (!runtime) return { state: 'pending', reason: 'no running workflow' };
      const observed = observedWorkflow(runtime);

      const guest = await observe('verified guest unavailable', () => deps.getVerifiedGuest());
      if (!guestReady(guest, guestAddress)) {
        return { state: 'pending', reason: 'approved guest is not active' };
      }

      const evidence = await measureWorkflowContribution(
        {
          approved: { manifestSha256, suiteSha256, assessorKey },
          manifestBytes: input.manifestBytes,
          suite: input.suite,
          runtime: observed,
          receipt: input.receipt,
        },
        { digest, verifySignature },
      );
      if (evidence.state !== 'measured') {
        return { state: 'pending', reason: evidence.reason };
      }

      const decision = await observe('guest dispatch unavailable', async () => {
        const res = await guest!.dispatchRaw(evidence.command);
        return { raw: res.raw, refused: res.refused };
      });

      const currentGuest = await observe('verified guest unavailable', () =>
        deps.getVerifiedGuest(),
      );
      if (generation() !== initialGeneration) {
        return { state: 'pending', reason: 'browser context changed during qualification' };
      }

      const currentRelease = await readPolicy();
      if (
        policyFields.some((f) => currentRelease?.[f] !== release[f]) ||
        observeNow('running workflow unavailable', () => deps.getRunningWorkflow()) !== runtime ||
        currentGuest !== guest ||
        !guestReady(currentGuest, guestAddress)
      ) {
        return { state: 'pending', reason: 'browser context changed during qualification' };
      }

      // Compare every byte of running weights through the last await.
      observed.readback();
      if (generation() !== initialGeneration) {
        return { state: 'pending', reason: 'browser context changed during qualification' };
      }

      if (decision.refused === true && decision.raw === 'contribution-admission:mismatched') {
        return { state: 'refused', reason: 'contribution evidence mismatch' };
      }
      if (decision.refused !== false || decision.raw !== 'contribution-admission:matched') {
        return { state: 'pending', reason: 'guest response unavailable' };
      }

      return {
        state: 'matched',
        releaseId,
        guestAddress,
        manifestSha256,
        suiteSha256,
        passedCases: evidence.casesPassed,
        command: evidence.command,
      };
    } catch (err) {
      if (err instanceof ObservationUnavailable) {
        return { state: 'pending', reason: err.reason };
      }
      return { state: 'refused', reason: 'invalid contribution evidence' };
    }
  }

  return async function qualify(input: {
    manifestBytes: Uint8Array;
    suite: WorkflowReviewSuite;
    receipt: ContributionBehaviorReceipt | null;
  }): Promise<QualificationOutcome> {
    try {
      const initialGeneration = generation();
      const result = await assess(input, initialGeneration);
      if (result.state !== 'pending' && generation() !== initialGeneration) {
        return { state: 'pending', reason: 'browser context changed during qualification' };
      }
      return result;
    } catch {
      return { state: 'pending', reason: 'context generation unavailable' };
    }
  };
}

/**
 * Generates an in-browser WebCrypto P-256 normative assessor binding (`prismpm/authority-binding/1`)
 * for local self-qualification and atomic weight-rewrite verification.
 */
export async function createBrowserAssessorAuthority(): Promise<{
  bindingId: string;
  bindingBytes: Uint8Array;
  bindingSha256: string;
  privateKey: CryptoKey;
  publicKey: CryptoKey;
}> {
  // Strictly non-extractable ephemeral in-memory keypair: private key cannot be exported or persisted,
  // and is garbage-collected immediately when the browser tab closes.
  const keyPair = await crypto.subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign', 'verify'],
  );
  const pubJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  // The binding is named by its own public key, so no name is chosen anywhere.
  const bindingId = `binding:${await sha256BytesHex(
    new TextEncoder().encode(`${String(pubJwk.x ?? '')}.${String(pubJwk.y ?? '')}`),
  )}`;
  const doc: AuthorityBindingDocument = {
    schema: AUTHORITY_BINDING_SCHEMA,
    id: bindingId,
    source_role: 'normative',
    signature_trust_root: {
      crv: 'P-256',
      kty: 'EC',
      x: String(pubJwk.x ?? ''),
      y: String(pubJwk.y ?? ''),
    },
  };
  if (!validPublicPoint(doc.signature_trust_root)) {
    throw new Error('Generated P-256 public key failed curve validation');
  }
  const bindingBytes = new TextEncoder().encode(JSON.stringify(doc));
  const bindingSha256 = await sha256BytesHex(bindingBytes);
  return {
    bindingId,
    bindingBytes,
    bindingSha256,
    privateKey: keyPair.privateKey,
    publicKey: keyPair.publicKey,
  };
}
