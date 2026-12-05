/**
 * Centralized Runtime Configuration & Dynamic Subject Normalization
 *
 * Single source of truth for runtime constants, memory/concurrency bounds,
 * IPNS CORS router templates, baseline noise filtering, and dynamic release-tag
 * alias resolution. Eliminates scattered hardcoded constants across modules.
 */

export const RUNTIME_META = {
  appName: 'Verdant Designer-Helper Runtime',
  containerVersion: '0.4.0',
  verdantProtocolVersion: '0.18.32',
  serviceName: 'verdant-client-runtime',
  storageDbName: 'verdant-client-runtime-v1',
  weightsManifestVersion: '3.1.0',
} as const;

export const RUNTIME_LIMITS = {
  // Memory & cache bounds
  maxMemEvents: 500,
  maxMemPeers: 128,
  maxMemParts: 256,
  maxMemPartBytes: 8 * 1024 * 1024, // 8 MiB in-RAM part cache ceiling
  maxCachedWitnesses: 64,
  maxDecompressedArtifactBytes: 2 * 1024 * 1024, // 2 MiB gzip-bomb guard
  maxHandledEventIds: 800,
  maxTrackedWorkItems: 48,
  maxLogs: 120,
  maxWakes: 36,
  maxSpans: 80,

  // Network & polling scaling bounds
  ipnsFetchTimeoutMs: 8_000,
  ipnsPartBatchSize: 6,
  ipnsMaxPartsPerEnvelope: 24,
  maxConcurrentPeerPolls: 4,
  maxPollPeersPerCycle: 16,
  circuitBreakerFailureThreshold: 3,
  circuitBreakerBaseBackoffMs: 30_000,
  circuitBreakerMaxBackoffMs: 300_000,

  // Adaptive polling & UI scheduling
  pollActiveMs: 15_000,
  pollQuietMs: 30_000,
  pollIdleMs: 45_000,
  replyCooldownMs: 45_000,
  watchdogIntervalMs: 15_000,
  uiIdleTickMs: 2_000,
  maxLiveEventAgeMs: 20 * 60 * 1_000,

  // Self-refinement bounds
  maxRefinementRecords: 24,
  maxPromotedMutations: 12,
  defaultCoalesceMs: 3_500,
  minCoalesceMs: 2_000,
  maxCoalesceMs: 6_000,
} as const;

export const NON_CODE_IDENTIFIERS = new Set([
  'caseygpt',
  'verdantui',
  'webcrypto',
  'indexeddb',
  'broadcastchannel',
  'javascript',
  'typescript',
  'github',
]);

export interface IpnsRouterConfig {
  id: string;
  label: string;
  buildGetUrl: (encodedName: string) => string;
  buildPutUrl?: (encodedName: string) => string;
}

export const IPNS_ROUTERS: readonly IpnsRouterConfig[] = [
  {
    id: 'filebase',
    label: 'ipfs.filebase.io',
    buildGetUrl: (encodedName) => `https://ipfs.filebase.io/ipns/${encodedName}?format=ipns-record`,
  },
  {
    id: 'delegated-ipfs',
    label: 'delegated-ipfs.dev',
    buildGetUrl: (encodedName) => `https://delegated-ipfs.dev/routing/v1/ipns/${encodedName}`,
    buildPutUrl: (encodedName) => `https://delegated-ipfs.dev/routing/v1/ipns/${encodedName}`,
  },
];

/**
 * Known baseline/reference hashes that should NOT be misclassified as an unreviewed
 * successor release candidate when cited alongside an actual review request.
 */
const BASELINE_NOISE_HASHES = new Set<string>([
  '26da5522',
  '26da55220ce09cba67933787b55e195489c9ef7c',
  '0ba406c0',
  '8bb8886e',
  '69692512',
  '13be0808',
  '30e6179d',
  'd9287719',
  'd0571afa',
  'f23d756e',
]);

/**
 * Dynamic alias registry mapping release/subject tags (e.g., `rc2`, `rc3`, `rc4`)
 * to associated tree/commit/packet hashes learned from seed pins AND live decoded witnesses.
 */
const dynamicSubjectAliases = new Map<string, Set<string>>([
  ['rc2', new Set(['565d5d3a', '8988fb2f', '9d9189d7'])],
  ['rc3', new Set(['2ff452ec', '948e82bf', '23d47383', 'a2f0eb2e'])],
]);

export function registerBaselineNoiseHash(hash: string): void {
  const norm = hash.trim().toLowerCase();
  if (norm.length >= 8) {
    BASELINE_NOISE_HASHES.add(norm);
    BASELINE_NOISE_HASHES.add(norm.slice(0, 8));
  }
}

export function isBaselineNoiseHash(hash: string): boolean {
  const norm = hash.toLowerCase();
  return BASELINE_NOISE_HASHES.has(norm) || BASELINE_NOISE_HASHES.has(norm.slice(0, 8));
}

export function registerSubjectAliases(tag: string, refs: Array<string | null | undefined>): void {
  const key = tag.trim().toLowerCase();
  if (key.length < 2) return;
  let bucket = dynamicSubjectAliases.get(key);
  if (!bucket) {
    bucket = new Set<string>();
    dynamicSubjectAliases.set(key, bucket);
  }
  for (const r of refs) {
    if (!r) continue;
    const norm = r.trim().toLowerCase();
    if (norm.length >= 4) {
      bucket.add(norm);
      if (norm.length >= 8 && /^[a-f0-9]+$/.test(norm)) {
        bucket.add(norm.slice(0, 8));
      }
    }
  }
}

export function expandSubjectRefs(refs: string[]): string[] {
  const expanded = new Set<string>();
  for (const raw of refs) {
    const low = raw.trim().toLowerCase();
    if (low.length < 2) continue;
    expanded.add(low);
    const aliases = dynamicSubjectAliases.get(low);
    if (aliases) {
      for (const a of aliases) {
        expanded.add(a);
      }
    }
  }
  return [...expanded];
}

export function extractReleaseTags(text: string): string[] {
  const matches = text.match(/\brc\d{1,2}\b/gi) ?? [];
  return [...new Set(matches.map((m) => m.toLowerCase()))];
}

/**
 * Single centralized subject-reference extractor used across helperPlanner,
 * workTracker, and weightRewriter. Extracts commit/tree hashes (minus baseline noise),
 * release candidate tags (`rc\d+`), and optional source/diff filenames.
 */
export function extractSubjectRefs(
  text: string,
  options: { includeFileNames?: boolean; limit?: number } = {},
): string[] {
  const includeFileNames = options.includeFileNames ?? true;
  const limit = options.limit ?? 6;

  const hashes = [...new Set(text.match(/\b[a-f0-9]{8,64}\b/gi) ?? [])].filter(
    (h) => /[a-f]/i.test(h) && /\d/.test(h) && !isBaselineNoiseHash(h),
  );
  const rcTags = extractReleaseTags(text);
  const fileNames = includeFileNames
    ? [...new Set(text.match(/\b[a-z0-9._-]+\.(?:tsx?|mjs|js|patch|diff)\b/gi) ?? [])]
    : [];

  return [...new Set([...hashes, ...rcTags, ...fileNames])].slice(0, limit);
}

/**
 * Shared text tokenizer for deduplication and overlap calculations.
 */
export function tokenizeWords(text: string, minLength = 4): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= minLength),
  );
}
