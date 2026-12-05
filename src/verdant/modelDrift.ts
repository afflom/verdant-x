/**
 * Client-side upstream register drift check.
 *
 * Fetches each pinned register straight from the browser and compares its SHA-256 with the pin
 * in `PINNED_UPSTREAM_REGISTERS`. Read-only, no server involved, so the runtime is a static site.
 */

import type { ModelDriftReport, RegisterDriftEntry } from '../types/container';
import { webCryptoSha256Hex } from './crypto';
import { PINNED_UPSTREAM_REGISTERS } from './studioModelBundle';

const FETCH_TIMEOUT_MS = 6_000;

async function checkRegister(reg: (typeof PINNED_UPSTREAM_REGISTERS)[number]): Promise<RegisterDriftEntry> {
  const base = {
    id: reg.id,
    repo: reg.repo,
    path: reg.path,
    pinnedSha256: reg.pinnedSha256,
    pinnedBytes: reg.pinnedBytes,
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`https://raw.githubusercontent.com/${reg.repo}/main/${reg.path}`, {
      signal: controller.signal,
    });
    if (!res.ok) return { ...base, upstreamSha256: null, upstreamBytes: null, status: 'unreachable' };
    const bytes = new Uint8Array(await res.arrayBuffer());
    const upstreamSha256 = await webCryptoSha256Hex(bytes);
    if (!upstreamSha256) return { ...base, upstreamSha256: null, upstreamBytes: null, status: 'unreachable' };
    return {
      ...base,
      upstreamSha256,
      upstreamBytes: bytes.byteLength,
      status: upstreamSha256 === reg.pinnedSha256 ? 'in-sync' : 'drifted',
    };
  } catch {
    return { ...base, upstreamSha256: null, upstreamBytes: null, status: 'unreachable' };
  } finally {
    clearTimeout(timer);
  }
}

export async function checkUpstreamModelDrift(): Promise<ModelDriftReport> {
  const entries = await Promise.all(PINNED_UPSTREAM_REGISTERS.map(checkRegister));
  const inSyncCount = entries.filter((e) => e.status === 'in-sync').length;
  const driftedCount = entries.filter((e) => e.status === 'drifted').length;
  const unreachableCount = entries.filter((e) => e.status === 'unreachable').length;
  const allUnreachable = unreachableCount === entries.length;
  return {
    checkedAt: new Date().toISOString(),
    checking: false,
    overallStatus: driftedCount > 0 ? 'drifted' : allUnreachable ? 'error' : 'in-sync',
    inSyncCount,
    driftedCount,
    unreachableCount,
    entries,
    errorMessage: allUnreachable ? 'Unable to reach the upstream registers' : null,
  };
}
