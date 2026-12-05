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
  ipnsFetchTimeoutMs: 4_500,
  ipnsPartBatchSize: 6,
  ipnsMaxPartsPerEnvelope: 24,
  maxConcurrentPeerPolls: 6,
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

export interface IpnsRouterConfig {
  id: string;
  label: string;
  buildGetUrl: (encodedName: string) => string;
  buildPutUrl?: (encodedName: string) => string;
}

export const IPNS_ROUTERS: readonly IpnsRouterConfig[] = [
  {
    id: 'delegated-ipfs',
    label: 'delegated-ipfs.dev',
    buildGetUrl: (encodedName) => `https://delegated-ipfs.dev/routing/v1/ipns/${encodedName}`,
    buildPutUrl: (encodedName) => `https://delegated-ipfs.dev/routing/v1/ipns/${encodedName}`,
  },
  {
    id: 'r4labs',
    label: 'ipfs.r4labs.org',
    buildGetUrl: (encodedName) => `https://ipfs.r4labs.org/ipns/${encodedName}?format=ipns-record`,
  },
];

/**
 * Dynamic baseline/identity noise hash set populated at runtime from observed peer
 * identity fingerprints (`prism:...-XXXXXXXX`) and declared baseline commits so
 * principal suffixes are never misclassified as unreviewed commit targets.
 */
const baselineNoiseHashes = new Set<string>();

/**
 * Dynamic alias registry mapping observed release/subject tags (e.g., `rc1`, `rc2`, ...)
 * to tree/commit/packet hashes learned strictly from live Verdant events and decoded witnesses.
 */
const dynamicSubjectAliases = new Map<string, Set<string>>();

export function registerBaselineNoiseHash(hash: string): void {
  const norm = hash.trim().toLowerCase();
  if (norm.length >= 8) {
    baselineNoiseHashes.add(norm);
    baselineNoiseHashes.add(norm.slice(0, 8));
  }
}

export function registerIdentityFingerprintNoise(prismId: string): void {
  const cleaned = prismId.trim().toLowerCase();
  const suffix = cleaned.split('-').pop();
  if (suffix && /^[a-f0-9]{8,16}$/.test(suffix)) {
    registerBaselineNoiseHash(suffix);
  }
}

export function isBaselineNoiseHash(hash: string): boolean {
  const norm = hash.toLowerCase();
  return baselineNoiseHashes.has(norm) || baselineNoiseHashes.has(norm.slice(0, 8));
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
 * Single centralized subject-reference extractor used across studioGeneratorPipeline,
 * workTracker, and wholeSpaceRewriter. Extracts commit/tree hashes (minus baseline noise),
 * release candidate tags (`rc\d+`), and optional source/diff filenames.
 */
export function extractSubjectRefs(
  text: string,
  options: { includeFileNames?: boolean; limit?: number } = {},
): string[] {
  const includeFileNames = options.includeFileNames ?? true;
  const limit = options.limit ?? 6;

  // Strip prefixed Verdant protocol identifiers (evt-, thr-, env-, inv-, hinv-, hreq-, prism:, sp-)
  // so event/thread/principal IDs are NEVER misclassified as raw git commit or tree hashes.
  const withoutPrefixedIds = text.replace(
    /\b(?:evt|thr|env|inv|hinv|hreq|sp)-[a-z0-9-]{4,64}\b|\bprism:[a-z0-9_-]{4,64}\b/gi,
    ' ',
  );

  const hashes = [...new Set(withoutPrefixedIds.match(/\b[a-f0-9]{8,64}\b/gi) ?? [])].filter(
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
