/**
 * Centralized Runtime Configuration & Dynamic Subject Normalization
 *
 * Single source of truth for runtime constants, memory/concurrency bounds,
 * IPNS CORS router templates, baseline noise filtering, and dynamic release-tag
 * alias resolution. Eliminates scattered hardcoded constants across modules.
 */

import parameterModel from '../../model/runtime-parameters.json';
import transportModel from '../../model/transport-routes.json';

export const RUNTIME_META = {
  appName: 'verdant-x',
  containerVersion: '0.4.0',
  verdantProtocolVersion: '0.18.32',
  serviceName: 'verdant-client-runtime',
  storageDbName: 'verdant-client-runtime-v1',
  weightsManifestVersion: '3.1.0',
} as const;

interface ParameterSpec {
  kind: 'requirement' | 'derived' | 'protocol' | 'bound';
  value?: number;
  of?: string;
  ratio?: [number, number];
  basis: string;
}

/** Resolves every parameter of model/runtime-parameters.json; a derived one is computed from its root. */
function resolveParameters(specs: Record<string, ParameterSpec>): Record<string, number> {
  const out: Record<string, number> = {};
  const resolve = (id: string, trail: string[]): number => {
    if (id in out) return out[id];
    const spec = specs[id];
    if (!spec) throw new Error(`runtime parameter ${id} is not in the model`);
    if (trail.includes(id)) throw new Error(`runtime parameter cycle: ${[...trail, id].join(' -> ')}`);
    let v: number;
    if (spec.kind === 'derived') {
      if (!spec.of || !spec.ratio) throw new Error(`derived parameter ${id} needs "of" and "ratio"`);
      v = Math.round((resolve(spec.of, [...trail, id]) * spec.ratio[0]) / spec.ratio[1]);
    } else {
      if (typeof spec.value !== 'number') throw new Error(`parameter ${id} needs a value`);
      v = spec.value;
    }
    out[id] = v;
    return v;
  };
  for (const id of Object.keys(specs)) resolve(id, []);
  return out;
}

/** Checks the model's invariants (e.g. RP-1: polling leaves half the reply budget for router lag). */
function checkInvariants(values: Record<string, number>, invariants: ReadonlyArray<{ id: string; rule: string }>): void {
  for (const inv of invariants) {
    const parts = inv.rule.split('<=').map((side) =>
      side.replace(/[A-Za-z][A-Za-z0-9]*/g, (name) => {
        if (!(name in values)) throw new Error(`invariant ${inv.id} names unknown parameter ${name}`);
        return String(values[name]);
      }),
    );
    for (const side of parts) {
      if (!/^[\d\s+*/.()-]+$/.test(side)) throw new Error(`invariant ${inv.id} is not arithmetic`);
    }
    const nums = parts.map((side) => Function(`"use strict"; return (${side});`)() as number);
    for (let i = 1; i < nums.length; i += 1) {
      if (!(nums[i - 1] <= nums[i])) throw new Error(`runtime parameter invariant ${inv.id} fails: ${inv.rule}`);
    }
  }
}

export type RuntimeParamId = keyof typeof parameterModel.parameters;

export const RUNTIME_PARAMS: Readonly<Record<RuntimeParamId, number>> = (() => {
  const values = resolveParameters(parameterModel.parameters as unknown as Record<string, ParameterSpec>);
  checkInvariants(values, parameterModel.invariants);
  return Object.freeze(values) as Record<RuntimeParamId, number>;
})();

export interface IpnsRouterConfig {
  id: string;
  label: string;
  buildGetUrl: (encodedName: string) => string;
  buildPutUrl?: (encodedName: string) => string;
}

interface TransportRoute {
  id: string;
  label?: string;
  url: string;
  kind: string;
  operations: readonly string[];
}

/**
 * IPNS routers are the delegated-routing routes VerdantUI's own bootstrap model declares
 * (model/transport-routes.json, generated with the oracle). No router address lives in code.
 */
export const IPNS_ROUTERS: readonly IpnsRouterConfig[] = (transportModel.routes as TransportRoute[])
  .filter((r) => r.kind === 'delegated-routing' && r.operations.includes('ipns:read'))
  .map((r) => {
    const base = r.url.replace(/\/+$/, '');
    const url = (encodedName: string) => `${base}/routing/v1/ipns/${encodedName}`;
    return {
      id: r.id,
      label: r.label ?? r.id,
      buildGetUrl: url,
      ...(r.operations.includes('ipns:write') ? { buildPutUrl: url } : {}),
    };
  });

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
