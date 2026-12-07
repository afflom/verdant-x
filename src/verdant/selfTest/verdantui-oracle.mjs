// Generated from afflom/VerdantUI @ b1bd7ff14859259d047a73c16d3de03c4421fa20 (Apache-2.0) by scripts/build-oracle.sh. Do not edit.
var __defProp = Object.defineProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};

// ../afflom/verdantui/src/engine/studioGeneratorCatalog.ts
var BLAKE3_IV = new Uint32Array([
  1779033703,
  3144134277,
  1013904242,
  2773480762,
  1359893119,
  2600822924,
  528734635,
  1541459225
]);
var BLAKE3_MSG_PERM = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];
var CHUNK_START = 1;
var CHUNK_END = 2;
var PARENT = 4;
var ROOT = 8;
function rotr32(x, n) {
  return (x >>> n | x << 32 - n) >>> 0;
}
function g(state, a, b, c, d, mx, my) {
  state[a] = state[a] + state[b] + mx >>> 0;
  state[d] = rotr32(state[d] ^ state[a], 16);
  state[c] = state[c] + state[d] >>> 0;
  state[b] = rotr32(state[b] ^ state[c], 12);
  state[a] = state[a] + state[b] + my >>> 0;
  state[d] = rotr32(state[d] ^ state[a], 8);
  state[c] = state[c] + state[d] >>> 0;
  state[b] = rotr32(state[b] ^ state[c], 7);
}
function round(state, m) {
  g(state, 0, 4, 8, 12, m[0], m[1]);
  g(state, 1, 5, 9, 13, m[2], m[3]);
  g(state, 2, 6, 10, 14, m[4], m[5]);
  g(state, 3, 7, 11, 15, m[6], m[7]);
  g(state, 0, 5, 10, 15, m[8], m[9]);
  g(state, 1, 6, 11, 12, m[10], m[11]);
  g(state, 2, 7, 8, 13, m[12], m[13]);
  g(state, 3, 4, 9, 14, m[14], m[15]);
}
function compress(cv, blockWords, counter, blockLen, flags) {
  const state = new Uint32Array([
    cv[0],
    cv[1],
    cv[2],
    cv[3],
    cv[4],
    cv[5],
    cv[6],
    cv[7],
    BLAKE3_IV[0],
    BLAKE3_IV[1],
    BLAKE3_IV[2],
    BLAKE3_IV[3],
    Number(counter & 0xffffffffn),
    Number(counter >> 32n & 0xffffffffn),
    blockLen >>> 0,
    flags >>> 0
  ]);
  const m = new Uint32Array(blockWords);
  const next = new Uint32Array(16);
  for (let r = 0; r < 7; r++) {
    round(state, m);
    if (r < 6) {
      for (let i = 0; i < 16; i++) next[i] = m[BLAKE3_MSG_PERM[i]];
      m.set(next);
    }
  }
  for (let i = 0; i < 8; i++) {
    state[i] = (state[i] ^ state[i + 8]) >>> 0;
    state[i + 8] = (state[i + 8] ^ cv[i]) >>> 0;
  }
  return state;
}
function bytesToWords(block2) {
  const words2 = new Uint32Array(16);
  const view = new DataView(block2.buffer, block2.byteOffset, block2.byteLength);
  for (let i = 0; i < 16; i++) {
    words2[i] = view.getUint32(i * 4, true);
  }
  return words2;
}
function blake3Hex(input) {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  const cvStack = [];
  let chunkCounter = 0n;
  const parentCv = (left, right) => {
    const words2 = new Uint32Array(16);
    words2.set(left, 0);
    words2.set(right, 8);
    return compress(BLAKE3_IV, words2, 0n, 64, PARENT).subarray(0, 8);
  };
  let offset = 0;
  let lastChunkCv = new Uint32Array(BLAKE3_IV);
  let lastBlockWords = new Uint32Array(16);
  let lastBlockLen = 0;
  let lastFlags = CHUNK_START | CHUNK_END;
  const totalChunks = Math.max(1, Math.ceil(bytes.byteLength / 1024));
  for (let c = 0; c < totalChunks; c++) {
    const chunkEnd = Math.min(offset + 1024, bytes.byteLength);
    const chunk = bytes.subarray(offset, chunkEnd);
    offset = chunkEnd;
    let cv = new Uint32Array(BLAKE3_IV);
    const numBlocks = Math.max(1, Math.ceil(chunk.byteLength / 64));
    for (let b = 0; b < numBlocks; b++) {
      const start = b * 64;
      const end = Math.min(start + 64, chunk.byteLength);
      const padded = new Uint8Array(64);
      padded.set(chunk.subarray(start, end));
      const words2 = bytesToWords(padded);
      let flags = 0;
      if (b === 0) flags |= CHUNK_START;
      if (b === numBlocks - 1) flags |= CHUNK_END;
      if (c === totalChunks - 1 && b === numBlocks - 1) {
        lastChunkCv = cv;
        lastBlockWords = words2;
        lastBlockLen = end - start;
        lastFlags = flags;
      } else {
        cv = new Uint32Array(compress(cv, words2, chunkCounter, end - start, flags).subarray(0, 8));
      }
    }
    if (c < totalChunks - 1) {
      let newCv = cv;
      let total = chunkCounter + 1n;
      while ((total & 1n) === 0n) {
        const left = cvStack.pop();
        newCv = new Uint32Array(parentCv(left, newCv));
        total >>= 1n;
      }
      cvStack.push(newCv);
      chunkCounter += 1n;
    }
  }
  let outWords;
  if (cvStack.length === 0) {
    outWords = compress(lastChunkCv, lastBlockWords, chunkCounter, lastBlockLen, lastFlags | ROOT).subarray(0, 8);
  } else {
    let right = new Uint32Array(
      compress(lastChunkCv, lastBlockWords, chunkCounter, lastBlockLen, lastFlags).subarray(0, 8)
    );
    while (cvStack.length > 1) {
      const left2 = cvStack.pop();
      right = new Uint32Array(parentCv(left2, right));
    }
    const left = cvStack.pop();
    const words2 = new Uint32Array(16);
    words2.set(left, 0);
    words2.set(right, 8);
    outWords = compress(BLAKE3_IV, words2, 0n, 64, PARENT | ROOT).subarray(0, 8);
  }
  const outBytes = new Uint8Array(32);
  const view = new DataView(outBytes.buffer);
  for (let i = 0; i < 8; i++) view.setUint32(i * 4, outWords[i], true);
  return Array.from(outBytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
function blake3Digest(input) {
  return `blake3:${blake3Hex(input)}`;
}
function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(",")}]`;
  const entries = Object.entries(value).sort(
    ([a], [b]) => a < b ? -1 : a > b ? 1 : 0
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

// ../afflom/verdantui/src/engine/verdantOpenTransport.ts
var BASE32_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
var BASE32_LOOKUP = new Map(
  Array.from(BASE32_ALPHABET).map((ch, idx) => [ch, idx])
);
var MULTICODEC_RAW = 85;
function encodeVarint(n) {
  if (!Number.isInteger(n) || n < 0) {
    throw new Error(`refused: invalid unsigned varint ${n}`);
  }
  const out = [];
  let v = n;
  while (v >= 128) {
    out.push(v & 127 | 128);
    v = Math.floor(v / 128);
  }
  out.push(v);
  return new Uint8Array(out);
}
function decodeVarint(bytes, offset) {
  let value = 0;
  let shift = 1;
  let pos = offset;
  while (pos < bytes.byteLength) {
    const b = bytes[pos++];
    value += (b & 127) * shift;
    if ((b & 128) === 0) {
      return { value, nextOffset: pos };
    }
    shift *= 128;
    if (shift > Number.MAX_SAFE_INTEGER) {
      throw new Error("refused: varint overflow");
    }
  }
  throw new Error("refused: truncated varint");
}
function base32EncodeLower(bytes) {
  let out = "";
  let bits = 0;
  let buffer = 0;
  for (let i = 0; i < bytes.byteLength; i++) {
    buffer = buffer << 8 | bytes[i];
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += BASE32_ALPHABET[buffer >>> bits & 31];
    }
  }
  if (bits > 0) {
    out += BASE32_ALPHABET[buffer << 5 - bits & 31];
  }
  return out;
}
function base32DecodeLower(str) {
  const out = [];
  let bits = 0;
  let buffer = 0;
  for (let i = 0; i < str.length; i++) {
    const val = BASE32_LOOKUP.get(str[i]);
    if (val === void 0) {
      throw new Error(`refused: invalid base32 character "${str[i]}"`);
    }
    buffer = buffer << 5 | val;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push(buffer >>> bits & 255);
    }
  }
  return new Uint8Array(out);
}
function concatBytes(parts) {
  const total = parts.reduce((sum, p) => sum + p.byteLength, 0);
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of parts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  return out;
}
var DELEGATED_PUT_RETRYABLE_STATUSES = /* @__PURE__ */ new Set([408, 425, 429, 502, 503, 504]);
var DELEGATED_PUT_DEFAULT_MAX_ATTEMPTS = 4;
var DELEGATED_PUT_DEFAULT_BASE_DELAY_MS = 350;
var DELEGATED_PUT_MAX_RETRY_AFTER_SECONDS = 15;
var DELEGATED_PUT_TYPE_ERROR_DEFAULT_MAX_ATTEMPTS = 2;
var DEFAULT_GATEWAY_429_COOLDOWN_MS = 6e4;
var MAX_GATEWAY_COOLDOWN_MS = 24 * 60 * 60 * 1e3;
var DEFAULT_OPAQUE_NETWORK_COOLDOWN_MS = 3e4;
var MAX_OPAQUE_NETWORK_COOLDOWN_MS = 3e5;
var TransportFailureError = class extends Error {
  constructor(message, detail) {
    super(message);
    this.name = "TransportFailureError";
    this.detail = detail;
  }
};
var gatewayCooldownUntilMs = /* @__PURE__ */ new Map();
var routeFailureCount = /* @__PURE__ */ new Map();
var scopePolicyDenials = /* @__PURE__ */ new Map();
function cooldownKeyForUrl(rawUrl) {
  const trimmed = rawUrl.trim();
  try {
    return new URL(trimmed).origin.toLowerCase();
  } catch {
    return trimmed.replace(/\/+$/, "").toLowerCase();
  }
}
function hostOnlyForUrl(rawUrl) {
  const trimmed = rawUrl.trim();
  try {
    return new URL(trimmed).host.toLowerCase();
  } catch {
    return trimmed.replace(/^https?:\/\//i, "").split("/")[0]?.toLowerCase() || trimmed;
  }
}
function scopeKeyForRoute(rawUrl, throttleScope) {
  const trimmed = throttleScope?.trim();
  if (trimmed) return `scope:${trimmed.toLowerCase()}`;
  const originKey = cooldownKeyForUrl(rawUrl);
  return originKey ? `scope:${originKey}` : null;
}
function computeModeledBackoffWithJitterMs(failureCount, opts) {
  const baseMs = Math.max(0, opts?.baseMs ?? DEFAULT_OPAQUE_NETWORK_COOLDOWN_MS);
  const maxMs = Math.max(baseMs, opts?.maxMs ?? MAX_OPAQUE_NETWORK_COOLDOWN_MS);
  const count = Math.max(1, Math.floor(failureCount));
  const rawExp = Math.min(maxMs, baseMs * Math.pow(2, count - 1));
  const ratio = Math.max(0, opts?.jitterRatio ?? 0.15);
  const rand = opts?.randomFn ? opts.randomFn() : Math.random();
  const jitter = Math.round(rawExp * ratio * Math.min(1, Math.max(0, rand)));
  return Math.min(MAX_GATEWAY_COOLDOWN_MS, rawExp + jitter);
}
function parseGatewayRetryAfterMs(headerOrSec, nowMs = Date.now()) {
  if (typeof headerOrSec === "number") {
    return Number.isFinite(headerOrSec) && headerOrSec >= 0 ? Math.min(Math.round(headerOrSec * 1e3), MAX_GATEWAY_COOLDOWN_MS) : null;
  }
  if (typeof headerOrSec !== "string") return null;
  const trimmed = headerOrSec.trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) && seconds >= 0 ? Math.min(Math.round(seconds * 1e3), MAX_GATEWAY_COOLDOWN_MS) : null;
  }
  const dateMs = Date.parse(trimmed);
  if (!Number.isNaN(dateMs)) {
    return Math.min(Math.max(0, dateMs - nowMs), MAX_GATEWAY_COOLDOWN_MS);
  }
  return null;
}
function markGatewayRateLimited(url, retryAfterHeaderOrSec, nowMs = Date.now(), opts) {
  const key = cooldownKeyForUrl(url);
  if (!key) return 0;
  const parsedMs = parseGatewayRetryAfterMs(retryAfterHeaderOrSec, nowMs);
  const cooldownMs = parsedMs !== null ? parsedMs : DEFAULT_GATEWAY_429_COOLDOWN_MS;
  const until = nowMs + cooldownMs;
  const prev = gatewayCooldownUntilMs.get(key) ?? 0;
  if (until > prev) {
    gatewayCooldownUntilMs.set(key, until);
  }
  const sKey = scopeKeyForRoute(url, opts?.throttleScope);
  if (sKey) {
    const prevScope = gatewayCooldownUntilMs.get(sKey) ?? 0;
    if (until > prevScope) {
      gatewayCooldownUntilMs.set(sKey, until);
    }
  }
  return cooldownMs;
}
function markRouteRateLimited(url, retryAfterHeaderOrSec, nowMs = Date.now(), opts) {
  const originKey = cooldownKeyForUrl(url);
  const sKey = scopeKeyForRoute(url, opts?.throttleScope);
  if (!originKey && !sKey) return 0;
  const countKey = sKey ?? originKey;
  const failures = (routeFailureCount.get(countKey) ?? 0) + 1;
  routeFailureCount.set(countKey, failures);
  const parsedMs = parseGatewayRetryAfterMs(retryAfterHeaderOrSec, nowMs);
  const modeledMs = computeModeledBackoffWithJitterMs(failures, { randomFn: opts?.randomFn });
  const cooldownMs = Math.min(
    MAX_GATEWAY_COOLDOWN_MS,
    Math.max(parsedMs !== null ? parsedMs : DEFAULT_GATEWAY_429_COOLDOWN_MS, modeledMs)
  );
  const until = nowMs + cooldownMs;
  for (const k of [originKey, sKey]) {
    if (!k) continue;
    const prev = gatewayCooldownUntilMs.get(k) ?? 0;
    if (until > prev) gatewayCooldownUntilMs.set(k, until);
  }
  return cooldownMs;
}
function markRouteOpaqueNetworkError(url, opts) {
  const nowMs = opts?.nowMs ?? Date.now();
  const originKey = cooldownKeyForUrl(url);
  const sKey = scopeKeyForRoute(url, opts?.throttleScope);
  if (!originKey && !sKey) return 0;
  const countKey = sKey ?? originKey;
  const failures = (routeFailureCount.get(countKey) ?? 0) + 1;
  routeFailureCount.set(countKey, failures);
  const cooldownMs = computeModeledBackoffWithJitterMs(failures, { randomFn: opts?.randomFn });
  const until = nowMs + cooldownMs;
  for (const k of [originKey, sKey]) {
    if (!k) continue;
    const prev = gatewayCooldownUntilMs.get(k) ?? 0;
    if (until > prev) gatewayCooldownUntilMs.set(k, until);
  }
  return cooldownMs;
}
function markScopePolicyDenied(url, reason, opts) {
  const nowMs = opts?.nowMs ?? Date.now();
  const originKey = cooldownKeyForUrl(url);
  const sKey = scopeKeyForRoute(url, opts?.throttleScope);
  for (const k of [originKey, sKey]) {
    if (k) scopePolicyDenials.set(k, { reason, recordedAtMs: nowMs });
  }
}
function getScopePolicyDenialReason(url, throttleScope) {
  const sKey = scopeKeyForRoute(url, throttleScope);
  if (sKey && scopePolicyDenials.has(sKey)) {
    return scopePolicyDenials.get(sKey).reason;
  }
  const originKey = cooldownKeyForUrl(url);
  if (originKey && scopePolicyDenials.has(originKey)) {
    return scopePolicyDenials.get(originKey).reason;
  }
  return null;
}
function getRouteCooldownRemainingMs(url, throttleScope, nowMs = Date.now()) {
  let maxRemaining = 0;
  const originKey = cooldownKeyForUrl(url);
  const sKey = scopeKeyForRoute(url, throttleScope);
  for (const key of [originKey, sKey]) {
    if (!key) continue;
    const until = gatewayCooldownUntilMs.get(key);
    if (until === void 0) continue;
    const remaining = until - nowMs;
    if (remaining <= 0) {
      gatewayCooldownUntilMs.delete(key);
      continue;
    }
    if (remaining > maxRemaining) maxRemaining = remaining;
  }
  return maxRemaining;
}
function getGatewayCooldownRemainingMs(url, nowMs = Date.now()) {
  const key = cooldownKeyForUrl(url);
  if (!key) return 0;
  const until = gatewayCooldownUntilMs.get(key);
  if (until === void 0) return 0;
  const remaining = until - nowMs;
  if (remaining <= 0) {
    gatewayCooldownUntilMs.delete(key);
    return 0;
  }
  return remaining;
}
function isGatewayRateLimited(url, nowMs = Date.now()) {
  return getGatewayCooldownRemainingMs(url, nowMs) > 0;
}
function clearGatewayCooldown(url, throttleScope) {
  const key = cooldownKeyForUrl(url);
  if (key) {
    gatewayCooldownUntilMs.delete(key);
    routeFailureCount.delete(key);
    scopePolicyDenials.delete(key);
  }
  const sKey = scopeKeyForRoute(url, throttleScope);
  if (sKey) {
    gatewayCooldownUntilMs.delete(sKey);
    routeFailureCount.delete(sKey);
    scopePolicyDenials.delete(sKey);
  }
}
function parseRetryAfterSeconds(headerVal) {
  const ms = parseGatewayRetryAfterMs(headerVal);
  return ms !== null ? ms / 1e3 : null;
}
function formatDelegatedGatewayRecoveryHint(baseUrl, detail) {
  return `refused: Delegated Routing V1 PUT ${detail} on ${hostOnlyForUrl(baseUrl)}. Configure a custom Delegated Routing URL (ipnsRoutingUrl) or Open Mailbox URL (openMailboxUrl) in Settings, or switch egress IP.`;
}
async function publishIpnsRecordDelegated(routingBaseUrl, ipnsName, signedRecordBytes, fetchImpl = globalThis.fetch.bind(globalThis), opts) {
  const base = routingBaseUrl.replace(/\/+$/, "");
  const host = hostOnlyForUrl(base);
  const stage = opts?.stage ?? "head-put";
  const nowMs = opts?.nowMs ?? Date.now();
  const denialReason = getScopePolicyDenialReason(base, opts?.throttleScope);
  if (denialReason) {
    throw new TransportFailureError(
      formatDelegatedGatewayRecoveryHint(base, `scope policy denied (${denialReason})`),
      {
        stage,
        operation: "ipns:write",
        host,
        status: 403,
        exposedRetryAfterSec: null,
        opaqueNetworkError: false,
        scopeDenied: true,
        indeterminateOutcome: false
      }
    );
  }
  const activeCooldownMs = getRouteCooldownRemainingMs(base, opts?.throttleScope, nowMs);
  if (activeCooldownMs > 0) {
    throw new TransportFailureError(
      formatDelegatedGatewayRecoveryHint(
        base,
        `rate-limited with HTTP 429 cooldown active (Retry-After: ${Math.ceil(activeCooldownMs / 1e3)}s)`
      ),
      {
        stage,
        operation: "ipns:write",
        host,
        status: 429,
        exposedRetryAfterSec: Math.ceil(activeCooldownMs / 1e3),
        opaqueNetworkError: false,
        scopeDenied: false,
        indeterminateOutcome: false
      }
    );
  }
  const url = `${base}/routing/v1/ipns/${encodeURIComponent(ipnsName)}`;
  const bodyBuf = signedRecordBytes.buffer.slice(
    signedRecordBytes.byteOffset,
    signedRecordBytes.byteOffset + signedRecordBytes.byteLength
  );
  const maxAttempts = Math.max(1, opts?.maxAttempts ?? DELEGATED_PUT_DEFAULT_MAX_ATTEMPTS);
  const netMaxAttempts = opts?.maxAttempts !== void 0 ? Math.min(maxAttempts, 3) : Math.min(maxAttempts, DELEGATED_PUT_TYPE_ERROR_DEFAULT_MAX_ATTEMPTS);
  const baseDelayMs = Math.max(0, opts?.baseDelayMs ?? DELEGATED_PUT_DEFAULT_BASE_DELAY_MS);
  const sleepImpl = opts?.sleepImpl ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  let lastError = null;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    let res;
    try {
      res = await fetchImpl(url, {
        method: "PUT",
        headers: { "Content-Type": "application/vnd.ipfs.ipns-record" },
        body: bodyBuf
      });
    } catch (err) {
      if (err instanceof TypeError) {
        const netMsg = err.message || "Failed to fetch";
        const netErr = new TransportFailureError(
          formatDelegatedGatewayRecoveryHint(
            base,
            `network/CORS failure (${netMsg} \u2014 possible browser CORS block on HTTP 429 rate-limit or unreachable gateway)`
          ),
          {
            stage: stage === "head-put" ? "preflight-or-network" : stage,
            operation: "ipns:write",
            host,
            status: null,
            browserError: netMsg,
            exposedRetryAfterSec: null,
            opaqueNetworkError: true,
            scopeDenied: false,
            indeterminateOutcome: false
          }
        );
        if (attempt + 1 < netMaxAttempts) {
          lastError = netErr;
          const shortDelay = Math.min(baseDelayMs, 250);
          const jitter = shortDelay > 0 ? Math.floor(Math.random() * Math.min(75, shortDelay)) : 0;
          await sleepImpl(shortDelay + jitter);
          continue;
        }
        markRouteOpaqueNetworkError(base, {
          throttleScope: opts?.throttleScope,
          nowMs: opts?.nowMs,
          randomFn: opts?.randomFn
        });
        throw netErr;
      }
      const errName = err instanceof Error ? err.name : "";
      const errMsg = err instanceof Error ? err.message : String(err);
      if (errName === "AbortError" || /timeout|timed out|abort/i.test(errMsg)) {
        throw new TransportFailureError(
          formatDelegatedGatewayRecoveryHint(base, `timed out (${errMsg || "timeout"})`),
          {
            stage,
            operation: "ipns:write",
            host,
            status: null,
            browserError: errMsg || "timeout",
            exposedRetryAfterSec: null,
            opaqueNetworkError: false,
            scopeDenied: false,
            indeterminateOutcome: true
          }
        );
      }
      throw err;
    }
    if (res.ok) {
      clearGatewayCooldown(base, opts?.throttleScope);
      return;
    }
    if (res.status === 403 || res.status === 451) {
      const reason = `HTTP ${res.status} policy denial`;
      markScopePolicyDenied(base, reason, { throttleScope: opts?.throttleScope, nowMs: opts?.nowMs });
      throw new TransportFailureError(formatDelegatedGatewayRecoveryHint(base, reason), {
        stage,
        operation: "ipns:write",
        host,
        status: res.status,
        exposedRetryAfterSec: null,
        opaqueNetworkError: false,
        scopeDenied: true,
        indeterminateOutcome: false
      });
    }
    const retryAfterHeader = res.headers?.get?.("Retry-After") ?? null;
    const retryAfterSec = parseRetryAfterSeconds(retryAfterHeader);
    if (res.status === 429 && retryAfterSec !== null && retryAfterSec > DELEGATED_PUT_MAX_RETRY_AFTER_SECONDS) {
      markRouteRateLimited(base, retryAfterHeader, opts?.nowMs, {
        throttleScope: opts?.throttleScope,
        randomFn: opts?.randomFn
      });
      throw new TransportFailureError(
        formatDelegatedGatewayRecoveryHint(
          base,
          `rate-limited with HTTP 429 (Retry-After: ${Math.ceil(retryAfterSec)}s; Cloudflare/gateway cooldown active)`
        ),
        {
          stage,
          operation: "ipns:write",
          host,
          status: 429,
          exposedRetryAfterSec: Math.ceil(retryAfterSec),
          opaqueNetworkError: false,
          scopeDenied: false,
          indeterminateOutcome: false
        }
      );
    }
    const statusErr = res.status === 429 ? new TransportFailureError(formatDelegatedGatewayRecoveryHint(base, "rate-limited with HTTP 429"), {
      stage,
      operation: "ipns:write",
      host,
      status: 429,
      exposedRetryAfterSec: retryAfterSec !== null ? Math.ceil(retryAfterSec) : null,
      opaqueNetworkError: false,
      scopeDenied: false,
      indeterminateOutcome: false
    }) : new TransportFailureError(`refused: Delegated Routing V1 PUT failed with HTTP ${res.status}`, {
      stage,
      operation: "ipns:write",
      host,
      status: res.status,
      exposedRetryAfterSec: retryAfterSec !== null ? Math.ceil(retryAfterSec) : null,
      opaqueNetworkError: false,
      scopeDenied: false,
      indeterminateOutcome: res.status === 504 || res.status === 408
    });
    if (DELEGATED_PUT_RETRYABLE_STATUSES.has(res.status) && attempt + 1 < maxAttempts) {
      lastError = statusErr;
      const retryAfterMs = retryAfterSec !== null ? Math.round(retryAfterSec * 1e3) : null;
      const jitter = baseDelayMs > 0 ? Math.floor(Math.random() * Math.min(100, baseDelayMs)) : 0;
      const delayMs = retryAfterMs ?? baseDelayMs * 2 ** attempt + jitter;
      await sleepImpl(delayMs);
      continue;
    }
    if (res.status === 429) {
      markRouteRateLimited(base, retryAfterHeader, opts?.nowMs, {
        throttleScope: opts?.throttleScope,
        randomFn: opts?.randomFn
      });
    }
    throw statusErr;
  }
  throw lastError ?? new Error("refused: Delegated Routing V1 PUT failed");
}
var textEncoder = new TextEncoder();
var MULTICODEC_LIBP2P_KEY = 114;
var MULTIHASH_IDENTITY = 0;
function pbVarintField(fieldNumber, value) {
  const tag2 = encodeVarint(fieldNumber << 3 | 0);
  const v = typeof value === "bigint" ? encodeBigVarint(value) : encodeVarint(value);
  return concatBytes([tag2, v]);
}
function pbBytesField(fieldNumber, payload) {
  return concatBytes([encodeVarint(fieldNumber << 3 | 2), encodeVarint(payload.byteLength), payload]);
}
function encodeBigVarint(value) {
  if (value < 0n) throw new Error("refused: negative bigint varint");
  const out = [];
  let v = value;
  while (v >= 0x80n) {
    out.push(Number(v & 0x7fn | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
  return new Uint8Array(out);
}
function encodeCborBigUint(major, value) {
  const v = typeof value === "bigint" ? value : BigInt(value);
  if (v < 24n) return new Uint8Array([major << 5 | Number(v)]);
  if (v < 256n) return new Uint8Array([major << 5 | 24, Number(v)]);
  if (v < 65536n) {
    const b2 = new Uint8Array(3);
    b2[0] = major << 5 | 25;
    new DataView(b2.buffer).setUint16(1, Number(v), false);
    return b2;
  }
  if (v < 0x100000000n) {
    const b2 = new Uint8Array(5);
    b2[0] = major << 5 | 26;
    new DataView(b2.buffer).setUint32(1, Number(v), false);
    return b2;
  }
  const b = new Uint8Array(9);
  b[0] = major << 5 | 27;
  new DataView(b.buffer).setBigUint64(1, v, false);
  return b;
}
function encodeCborText(s) {
  const b = textEncoder.encode(s);
  return concatBytes([encodeCborBigUint(3, b.byteLength), b]);
}
function encodeCborBytes(b) {
  return concatBytes([encodeCborBigUint(2, b.byteLength), b]);
}
function encodeIdentityCidV1(bytes) {
  if (bytes.byteLength > 8192) {
    throw new Error(`refused: identity CID payload ${bytes.byteLength} exceeds 8192-byte limit`);
  }
  const cidBytes = concatBytes([
    new Uint8Array([1, MULTICODEC_RAW, MULTIHASH_IDENTITY]),
    encodeVarint(bytes.byteLength),
    bytes
  ]);
  return `b${base32EncodeLower(cidBytes)}`;
}
function decodeIdentityCidV1(cid) {
  const clean = cid.trim();
  if (!clean.startsWith("b")) throw new Error("refused: identity CID must be base32lower");
  const raw = base32DecodeLower(clean.slice(1));
  if (raw.byteLength < 4 || raw[0] !== 1 || raw[1] !== MULTICODEC_RAW || raw[2] !== MULTIHASH_IDENTITY) {
    throw new Error("refused: not a CIDv1 raw+identity CID");
  }
  const len = decodeVarint(raw, 3);
  const start = len.nextOffset;
  if (start + len.value !== raw.byteLength) {
    throw new Error("refused: identity CID length mismatch");
  }
  return raw.slice(start);
}
function base36DecodeLower(str) {
  const clean = str.toLowerCase();
  let val = 0n;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charCodeAt(i);
    let digit = -1;
    if (ch >= 48 && ch <= 57) digit = ch - 48;
    else if (ch >= 97 && ch <= 122) digit = ch - 87;
    if (digit < 0 || digit >= 36) throw new Error("refused: invalid base36 character");
    val = val * 36n + BigInt(digit);
  }
  const hex3 = val === 0n ? "00" : val.toString(16);
  const padded = hex3.length % 2 === 1 ? `0${hex3}` : hex3;
  const out = new Uint8Array(padded.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = Number.parseInt(padded.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
function base36EncodeLower(bytes) {
  let val = 0n;
  for (let i = 0; i < bytes.length; i++) {
    val = val << 8n | BigInt(bytes[i]);
  }
  return val.toString(36);
}
function deriveEd25519IpnsName(rawPublicKey32, encoding = "base36") {
  if (rawPublicKey32.byteLength !== 32) {
    throw new Error("refused: Ed25519 raw public key must be 32 bytes");
  }
  const pbPub = concatBytes([pbVarintField(1, 1), pbBytesField(2, rawPublicKey32)]);
  const cidBytes = concatBytes([
    new Uint8Array([1, MULTICODEC_LIBP2P_KEY, MULTIHASH_IDENTITY]),
    encodeVarint(pbPub.byteLength),
    pbPub
  ]);
  return encoding === "base36" ? `k${base36EncodeLower(cidBytes)}` : `b${base32EncodeLower(cidBytes)}`;
}
function extractEd25519PubKeyFromIpnsName(ipnsName) {
  const clean = ipnsName.trim();
  let raw;
  if (clean.startsWith("k")) {
    raw = base36DecodeLower(clean.slice(1));
  } else if (clean.startsWith("b")) {
    raw = base32DecodeLower(clean.slice(1));
  } else {
    throw new Error("refused: IPNS CIDv1 name must start with k (base36) or b (base32lower)");
  }
  if (raw.byteLength < 40 || raw[0] !== 1 || raw[1] !== MULTICODEC_LIBP2P_KEY || raw[2] !== MULTIHASH_IDENTITY) {
    throw new Error("refused: IPNS name is not an Ed25519 identity libp2p-key CIDv1");
  }
  const len = decodeVarint(raw, 3);
  const pb = raw.subarray(len.nextOffset, len.nextOffset + len.value);
  if (pb.byteLength !== 36 || pb[0] !== 8 || pb[1] !== 1 || pb[2] !== 18 || pb[3] !== 32) {
    throw new Error("refused: unexpected libp2p Ed25519 PublicKey protobuf layout");
  }
  return pb.slice(4, 36);
}
async function createEd25519IpnsKeypair() {
  const subtle2 = globalThis.crypto?.subtle;
  if (!subtle2) throw new Error("refused: WebCrypto SubtleCrypto unavailable");
  const kp = await subtle2.generateKey("Ed25519", true, ["sign", "verify"]);
  const rawPub = new Uint8Array(await subtle2.exportKey("raw", kp.publicKey));
  const publicKeyJwk = await subtle2.exportKey("jwk", kp.publicKey);
  const privateKeyJwk = await subtle2.exportKey("jwk", kp.privateKey);
  return {
    schema: "verdant/ipns-ed25519-key/1",
    ipnsName: deriveEd25519IpnsName(rawPub),
    publicKeyJwk,
    privateKeyJwk
  };
}
async function createSignedIpnsV2Record(opts) {
  const subtle2 = globalThis.crypto?.subtle;
  if (!subtle2) throw new Error("refused: WebCrypto SubtleCrypto unavailable");
  const key = await subtle2.importKey("jwk", opts.privateKeyJwk, "Ed25519", false, ["sign"]);
  const now = opts.nowMs ?? Date.now();
  const validityIso = new Date(now + (opts.validityMs ?? 24 * 36e5)).toISOString().replace("Z", "000000Z");
  const valueBuf = textEncoder.encode(opts.value);
  const validityBuf = textEncoder.encode(validityIso);
  const seq = BigInt(opts.sequence);
  const ttlNs = BigInt(Math.max(1e3, opts.ttlMs ?? 3e5)) * 1000000n;
  const cborData = concatBytes([
    encodeCborBigUint(5, 5),
    encodeCborText("TTL"),
    encodeCborBigUint(0, ttlNs),
    encodeCborText("Value"),
    encodeCborBytes(valueBuf),
    encodeCborText("Sequence"),
    encodeCborBigUint(0, seq),
    encodeCborText("Validity"),
    encodeCborBytes(validityBuf),
    encodeCborText("ValidityType"),
    encodeCborBigUint(0, 0)
  ]);
  const sigInput = concatBytes([textEncoder.encode("ipns-signature:"), cborData]);
  const sigBuf = new Uint8Array(
    await subtle2.sign(
      "Ed25519",
      key,
      sigInput.buffer.slice(sigInput.byteOffset, sigInput.byteOffset + sigInput.byteLength)
    )
  );
  if (opts.v2Only) {
    return concatBytes([pbBytesField(8, sigBuf), pbBytesField(9, cborData)]);
  }
  return concatBytes([
    pbBytesField(1, valueBuf),
    pbVarintField(3, 0),
    pbBytesField(4, validityBuf),
    pbVarintField(5, seq),
    pbVarintField(6, ttlNs),
    pbBytesField(8, sigBuf),
    pbBytesField(9, cborData)
  ]);
}
function decodeCborMap(bytes) {
  let pos = 0;
  const readLen = (additional) => {
    if (additional < 24) return additional;
    if (additional === 24) return bytes[pos++];
    if (additional === 25) {
      const v = new DataView(bytes.buffer, bytes.byteOffset + pos, 2).getUint16(0, false);
      pos += 2;
      return v;
    }
    if (additional === 26) {
      const v = new DataView(bytes.buffer, bytes.byteOffset + pos, 4).getUint32(0, false);
      pos += 4;
      return v;
    }
    if (additional === 27) {
      const v = new DataView(bytes.buffer, bytes.byteOffset + pos, 8).getBigUint64(0, false);
      pos += 8;
      return Number(v);
    }
    throw new Error(`refused: unsupported CBOR length info ${additional}`);
  };
  const readVal = () => {
    const hdr = bytes[pos++];
    const major = hdr >>> 5;
    const info = hdr & 31;
    if (major === 0) return readLen(info);
    if (major === 1) return -1 - readLen(info);
    if (major === 2) {
      const len = readLen(info);
      const slice = bytes.slice(pos, pos + len);
      pos += len;
      return slice;
    }
    if (major === 3) {
      const len = readLen(info);
      const text = new TextDecoder().decode(bytes.subarray(pos, pos + len));
      pos += len;
      return text;
    }
    if (major === 4) {
      const len = readLen(info);
      const arr = [];
      for (let i = 0; i < len; i++) arr.push(readVal());
      return arr;
    }
    if (major === 5) {
      const len = readLen(info);
      const obj = {};
      for (let i = 0; i < len; i++) {
        const k = String(readVal());
        obj[k] = readVal();
      }
      return obj;
    }
    throw new Error(`refused: unsupported CBOR major type ${major}`);
  };
  const parsed = readVal();
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("refused: IPNS V2 CBOR data must be a map");
  }
  return parsed;
}
async function verifyAndDecodeIpnsV2Record(ipnsName, recordBytes, options) {
  const subtle2 = globalThis.crypto?.subtle;
  if (!subtle2) return { ok: false, reason: "WebCrypto unavailable", ipnsName };
  let rawPub;
  try {
    rawPub = extractEd25519PubKeyFromIpnsName(ipnsName);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : "invalid IPNS name", ipnsName };
  }
  let pos = 0;
  let valueBytes = null;
  let validityBytes = null;
  let seq = 0;
  let sigV2 = null;
  let cborData = null;
  try {
    while (pos < recordBytes.byteLength) {
      const tag2 = decodeVarint(recordBytes, pos);
      pos = tag2.nextOffset;
      const fieldNum = tag2.value >>> 3;
      const wireType = tag2.value & 7;
      if (wireType === 0) {
        let val = 0n;
        let shift = 0n;
        while (pos < recordBytes.byteLength) {
          const b = recordBytes[pos++];
          val |= BigInt(b & 127) << shift;
          if ((b & 128) === 0) break;
          shift += 7n;
        }
        if (fieldNum === 5) seq = Number(val);
      } else if (wireType === 2) {
        const len = decodeVarint(recordBytes, pos);
        pos = len.nextOffset;
        if (pos + len.value > recordBytes.byteLength) {
          return { ok: false, reason: "truncated protobuf field", ipnsName };
        }
        const slice = recordBytes.subarray(pos, pos + len.value);
        pos += len.value;
        if (fieldNum === 1) valueBytes = slice;
        else if (fieldNum === 4) validityBytes = slice;
        else if (fieldNum === 8) sigV2 = slice;
        else if (fieldNum === 9) cborData = slice;
      } else {
        return { ok: false, reason: `unsupported protobuf wire type ${wireType}`, ipnsName };
      }
    }
  } catch {
    return { ok: false, reason: "malformed IPNS protobuf", ipnsName };
  }
  if (!sigV2 || !cborData) {
    return { ok: false, reason: "missing required IPNS V2 fields (signatureV2, data)", ipnsName };
  }
  const pubKey = await subtle2.importKey(
    "raw",
    rawPub.buffer.slice(rawPub.byteOffset, rawPub.byteOffset + rawPub.byteLength),
    "Ed25519",
    false,
    ["verify"]
  );
  const sigInput = concatBytes([textEncoder.encode("ipns-signature:"), cborData]);
  const valid = await subtle2.verify(
    "Ed25519",
    pubKey,
    sigV2.buffer.slice(sigV2.byteOffset, sigV2.byteOffset + sigV2.byteLength),
    sigInput.buffer.slice(sigInput.byteOffset, sigInput.byteOffset + sigInput.byteLength)
  );
  if (!valid) {
    return { ok: false, reason: "IPNS V2 Ed25519 signature invalid", ipnsName };
  }
  let cborMap;
  try {
    cborMap = decodeCborMap(cborData);
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : "malformed IPNS V2 CBOR data", ipnsName };
  }
  if (options?.requireSignedFields && (!(cborMap.Value instanceof Uint8Array) || !(cborMap.Validity instanceof Uint8Array) || cborMap.ValidityType !== 0 || !Number.isSafeInteger(cborMap.Sequence) || Number(cborMap.Sequence) < 0)) {
    return { ok: false, reason: "missing or invalid signed IPNS value, sequence or end of life", ipnsName };
  }
  const cborVal = cborMap.Value;
  const effectiveValueBytes = cborVal instanceof Uint8Array ? cborVal : typeof cborVal === "string" ? textEncoder.encode(cborVal) : valueBytes;
  if (!effectiveValueBytes) {
    return { ok: false, reason: "missing Value in IPNS V2 record", ipnsName };
  }
  const cborSeq = typeof cborMap.Sequence === "number" ? cborMap.Sequence : seq;
  const cborValidity = cborMap.Validity;
  const validity = cborValidity instanceof Uint8Array ? new TextDecoder().decode(cborValidity) : typeof cborValidity === "string" ? cborValidity : validityBytes ? new TextDecoder().decode(validityBytes) : void 0;
  const value = new TextDecoder().decode(effectiveValueBytes);
  let embeddedBytes;
  if (value.startsWith("/ipfs/bafkq")) {
    try {
      embeddedBytes = decodeIdentityCidV1(value.slice("/ipfs/".length));
    } catch {
      return { ok: false, reason: "malformed embedded identity-CIDv1 in IPNS value", ipnsName };
    }
  }
  return {
    ok: true,
    reason: "ok",
    ipnsName,
    value,
    sequence: cborSeq,
    validity,
    embeddedBytes
  };
}

// ../afflom/verdantui/src/engine/verdantHelperOnboarding.ts
var HELPER_INVITE_SCHEMA = "verdant/helper-invite/1";
var HELPER_JOIN_REQUEST_SCHEMA = "verdant/helper-join-request/1";
var HELPER_AUTHORIZATION_SCHEMA = "verdant/helper-authorization/1";
var HELPER_REVOCATION_SCHEMA = "verdant/helper-revocation/1";
var VALID_AGENT_SCOPES = /* @__PURE__ */ new Set([
  "chat",
  "propose-branch",
  "read-custody"
]);
var IPNS_NAME_RE = /^k51[a-z0-9]{40,80}$/;
var te = new TextEncoder();
function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
function hexToBytes(hex3) {
  const clean = hex3.trim();
  if (clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    throw new Error("Invalid hex signature");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
function toBase64Url(str) {
  const bytes = te.encode(str);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function randomId(prefix) {
  const rand = new Uint8Array(8);
  globalThis.crypto.getRandomValues(rand);
  return `${prefix}-${bytesToHex(rand)}`;
}
async function signDigestP256(privateKeyJwk, digest) {
  const subtle2 = globalThis.crypto?.subtle;
  if (!subtle2) throw new Error("WebCrypto SubtleCrypto unavailable");
  const key = await subtle2.importKey(
    "jwk",
    privateKeyJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  const sigBuf = await subtle2.sign(
    { name: "ECDSA", hash: "SHA-256" },
    key,
    te.encode(digest)
  );
  return bytesToHex(new Uint8Array(sigBuf));
}
async function verifyDigestP256(publicKeyJwk, digest, signatureHex) {
  const subtle2 = globalThis.crypto?.subtle;
  if (!subtle2 || !publicKeyJwk) return false;
  try {
    const key = await subtle2.importKey(
      "jwk",
      publicKeyJwk,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    );
    const sig = hexToBytes(signatureHex);
    const sigArr = new Uint8Array(sig.byteLength);
    sigArr.set(sig);
    return await subtle2.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      sigArr,
      te.encode(digest)
    );
  } catch {
    return false;
  }
}
function normalizeScopes(scopes) {
  const cleaned = (scopes ?? []).filter((s) => VALID_AGENT_SCOPES.has(s));
  return cleaned.length > 0 ? [...new Set(cleaned)] : ["chat", "propose-branch"];
}
async function createHelperInviteLink(params) {
  if (!params.ownerIdentity.privateKeyJwk) {
    throw new Error("Owner signing key unavailable");
  }
  if (!IPNS_NAME_RE.test(params.ownerIpnsMailbox)) {
    throw new Error("Owner IPNS mailbox must be a valid k51... name");
  }
  const joinDropKp = await createEd25519IpnsKeypair();
  const nowMs = Date.now();
  const issuedAt = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + (params.ttlMs ?? 24 * 60 * 60 * 1e3)).toISOString();
  const inviteId = randomId("hinv");
  const label = params.label.trim() || "Helper Agent";
  const scopes = normalizeScopes(params.scopes);
  const releaseSourceUrl = params.releaseSourceUrl.trim();
  const unsigned = {
    schema: HELPER_INVITE_SCHEMA,
    inviteId,
    ownerPrismId: params.ownerIdentity.prismId,
    ownerIpnsMailbox: params.ownerIpnsMailbox,
    ownerPublicKeyJwk: params.ownerIdentity.publicKeyJwk,
    ...params.ownerHpkePublicKey ? { ownerHpkePublicKey: params.ownerHpkePublicKey } : {},
    label,
    scopes,
    releaseSourceUrl,
    ...params.expectedMcpSha256 ? { expectedMcpSha256: params.expectedMcpSha256 } : {},
    joinDropIpnsName: joinDropKp.ipnsName,
    issuedAt,
    expiresAt
  };
  const digest = blake3Digest(canonicalJson(unsigned));
  const signatureHex = await signDigestP256(params.ownerIdentity.privateKeyJwk, digest);
  const card = { ...unsigned, digest, signatureHex };
  const payload = {
    card,
    joinDropKey: {
      ipnsName: joinDropKp.ipnsName,
      publicKeyJwk: joinDropKp.publicKeyJwk,
      privateKeyJwk: joinDropKp.privateKeyJwk
    }
  };
  const cleanBase = params.baseUrl.split("#")[0];
  const url = `${cleanBase}#helper-invite=${toBase64Url(JSON.stringify(payload))}`;
  const record = {
    inviteId,
    label,
    scopes,
    joinDropIpnsName: joinDropKp.ipnsName,
    releaseSourceUrl,
    issuedAt,
    expiresAt,
    status: "pending"
  };
  return { url, payload, record };
}
async function verifyHelperJoinRequest(params) {
  const req = params.request;
  if (!req || req.schema !== HELPER_JOIN_REQUEST_SCHEMA) {
    return { ok: false, reason: "ERR_INVALID_JOIN_SCHEMA" };
  }
  if (params.revokedPrismIds.has(req.helperPrismId)) {
    return { ok: false, reason: `ERR_HELPER_REVOKED: ${req.helperPrismId} is revoked and cannot join` };
  }
  if (!IPNS_NAME_RE.test(req.helperIpnsMailbox) || !req.helperHpkePublicKey) {
    return { ok: false, reason: "ERR_INVALID_HELPER_KEYS" };
  }
  if (params.activeInvite) {
    if (params.activeInvite.inviteId !== req.inviteId) {
      return { ok: false, reason: "ERR_INVITE_ID_MISMATCH" };
    }
    if (params.activeInvite.status !== "pending") {
      return { ok: false, reason: `ERR_INVITE_NOT_PENDING: invite status is ${params.activeInvite.status}` };
    }
    const expMs = Date.parse(params.activeInvite.expiresAt);
    if (!Number.isFinite(expMs) || expMs <= (params.nowMs ?? Date.now())) {
      return { ok: false, reason: "ERR_INVITE_EXPIRED" };
    }
  }
  const unsigned = {
    schema: req.schema,
    requestId: req.requestId,
    inviteId: req.inviteId,
    ownerPrismId: req.ownerPrismId,
    helperPrismId: req.helperPrismId,
    helperIpnsMailbox: req.helperIpnsMailbox,
    helperPublicKeyJwk: req.helperPublicKeyJwk,
    helperHpkePublicKey: req.helperHpkePublicKey,
    label: req.label,
    scopes: req.scopes,
    submittedAt: req.submittedAt
  };
  const expectedDigest = blake3Digest(canonicalJson(unsigned));
  if (expectedDigest !== req.digest) {
    return { ok: false, reason: "ERR_JOIN_DIGEST_MISMATCH" };
  }
  const validSig = await verifyDigestP256(req.helperPublicKeyJwk, req.digest, req.signatureHex);
  if (!validSig) {
    return { ok: false, reason: "ERR_JOIN_SIGNATURE_INVALID" };
  }
  return { ok: true };
}
async function createSignedHelperAuthorization(params) {
  if (!params.ownerIdentity.privateKeyJwk) {
    throw new Error("Owner signing key unavailable");
  }
  if (params.revokedPrismIds.has(params.joinRequest.helperPrismId)) {
    throw new Error(`ERR_HELPER_REVOKED: cannot authorize revoked helper ${params.joinRequest.helperPrismId}`);
  }
  const unsigned = {
    schema: HELPER_AUTHORIZATION_SCHEMA,
    grantId: randomId("hauth"),
    inviteId: params.joinRequest.inviteId,
    ownerPrismId: params.ownerIdentity.prismId,
    ownerPublicKeyJwk: params.ownerIdentity.publicKeyJwk,
    helperPrismId: params.joinRequest.helperPrismId,
    helperIpnsMailbox: params.joinRequest.helperIpnsMailbox,
    helperPublicKeyJwk: params.joinRequest.helperPublicKeyJwk,
    helperHpkePublicKey: params.joinRequest.helperHpkePublicKey,
    label: params.joinRequest.label,
    scopes: normalizeScopes(params.scopes ?? params.joinRequest.scopes),
    issuedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  const digest = blake3Digest(canonicalJson(unsigned));
  const signatureHex = await signDigestP256(params.ownerIdentity.privateKeyJwk, digest);
  return { ...unsigned, digest, signatureHex };
}
async function createSignedHelperRevocation(params) {
  if (!params.ownerIdentity.privateKeyJwk) {
    throw new Error("Owner signing key unavailable");
  }
  const unsigned = {
    schema: HELPER_REVOCATION_SCHEMA,
    revocationId: randomId("hrev"),
    ownerPrismId: params.ownerIdentity.prismId,
    ownerPublicKeyJwk: params.ownerIdentity.publicKeyJwk,
    targetPrismId: params.targetPrismId,
    ...params.targetIpnsMailbox ? { targetIpnsMailbox: params.targetIpnsMailbox } : {},
    reason: params.reason?.trim() || "Revoked by owner",
    revokedAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  const digest = blake3Digest(canonicalJson(unsigned));
  const signatureHex = await signDigestP256(params.ownerIdentity.privateKeyJwk, digest);
  return { ...unsigned, digest, signatureHex };
}

// ../afflom/verdantui/src/generated/studio/history-envelope.mjs
var IV = new Uint32Array([1779033703, 3144134277, 1013904242, 2773480762, 1359893119, 2600822924, 528734635, 1541459225]);
var PERM = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];
var CHUNK_START2 = 1;
var CHUNK_END2 = 2;
var PARENT2 = 4;
var ROOT2 = 8;
function compress2(cv, m, counter, len, flags) {
  const v = new Uint32Array(16);
  v.set(cv);
  v.set(IV.subarray(0, 4), 8);
  v[12] = counter >>> 0;
  v[13] = Math.floor(counter / 4294967296) >>> 0;
  v[14] = len;
  v[15] = flags;
  const rot = (x, n) => x >>> n | x << 32 - n;
  const g2 = (a, b, c, d, x, y) => {
    v[a] = v[a] + v[b] + x >>> 0;
    v[d] = rot(v[d] ^ v[a], 16);
    v[c] = v[c] + v[d] >>> 0;
    v[b] = rot(v[b] ^ v[c], 12);
    v[a] = v[a] + v[b] + y >>> 0;
    v[d] = rot(v[d] ^ v[a], 8);
    v[c] = v[c] + v[d] >>> 0;
    v[b] = rot(v[b] ^ v[c], 7);
  };
  let w = Uint32Array.from(m);
  for (let r = 0; r < 7; r++) {
    g2(0, 4, 8, 12, w[0], w[1]);
    g2(1, 5, 9, 13, w[2], w[3]);
    g2(2, 6, 10, 14, w[4], w[5]);
    g2(3, 7, 11, 15, w[6], w[7]);
    g2(0, 5, 10, 15, w[8], w[9]);
    g2(1, 6, 11, 12, w[10], w[11]);
    g2(2, 7, 8, 13, w[12], w[13]);
    g2(3, 4, 9, 14, w[14], w[15]);
    w = Uint32Array.from(PERM, (i) => w[i]);
  }
  for (let i = 0; i < 8; i++) {
    v[i] ^= v[i + 8];
    v[i + 8] ^= cv[i];
  }
  return v;
}
var words = (b, o) => {
  const w = new Uint32Array(16);
  for (let i = 0; i < 64 && o + i < b.length; i++) w[i >> 2] |= b[o + i] << 8 * (i & 3);
  return w;
};
function blake3(bytes) {
  const stack = [];
  const chunks = Math.max(1, Math.ceil(bytes.length / 1024));
  let out;
  for (let c = 0; c < chunks; c++) {
    const start = c * 1024, end = Math.min(start + 1024, bytes.length), blocks = Math.max(1, Math.ceil((end - start) / 64));
    let cv = IV;
    for (let b = 0; b < blocks; b++) {
      const o2 = start + b * 64, len = Math.min(64, end - o2);
      let flags = (b === 0 ? CHUNK_START2 : 0) | (b === blocks - 1 ? CHUNK_END2 : 0);
      if (c === chunks - 1 && b === blocks - 1 && stack.length === 0) flags |= ROOT2;
      cv = compress2(cv, words(bytes, o2), c, len, flags).slice(0, 8);
    }
    if (c === chunks - 1) {
      out = cv;
      break;
    }
    let total = c + 1;
    while ((total & 1) === 0) {
      const left = stack.pop();
      const m = new Uint32Array(16);
      m.set(left);
      m.set(cv, 8);
      cv = compress2(IV, m, 0, 64, PARENT2).slice(0, 8);
      total >>= 1;
    }
    stack.push(cv);
  }
  while (stack.length) {
    const left = stack.pop();
    const m = new Uint32Array(16);
    m.set(left);
    m.set(out, 8);
    out = compress2(IV, m, 0, 64, PARENT2 | (stack.length === 0 ? ROOT2 : 0)).slice(0, 8);
  }
  const o = new Uint8Array(32);
  for (let i = 0; i < 32; i++) o[i] = out[i >> 2] >>> 8 * (i & 3) & 255;
  return Array.from(o, (x) => x.toString(16).padStart(2, "0")).join("");
}
var cls = (u) => u >= 97 && u <= 122 ? 1 : u >= 65 && u <= 90 ? 2 : u >= 48 && u <= 57 ? 3 : 0;
function ambiguous(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const x = a.charCodeAt(i), y = b.charCodeAt(i);
    if (x !== y) return !(cls(x) && cls(x) === cls(y));
  }
  return false;
}
function keyOrderConflict(value) {
  if (value === null || typeof value !== "object") return null;
  if (Array.isArray(value)) {
    for (const x of value) {
      const c = keyOrderConflict(x);
      if (c) return c;
    }
    return null;
  }
  const keys2 = Object.keys(value);
  for (let i = 0; i < keys2.length; i++) for (let j = i + 1; j < keys2.length; j++) if (ambiguous(keys2[i], keys2[j])) return [keys2[i], keys2[j]];
  for (const k of keys2) {
    const c = keyOrderConflict(value[k]);
    if (c) return c;
  }
  return null;
}
var units = (a, b) => a < b ? -1 : a > b ? 1 : 0;
function jcs(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(jcs).join(",") + "]";
  return "{" + Object.keys(value).sort(units).map((k) => JSON.stringify(k) + ":" + jcs(value[k])).join(",") + "}";
}
var te2 = new TextEncoder();
var unhex = (h) => Uint8Array.from(h.match(/../g), (x) => parseInt(x, 16));
async function p256(jwk, sigHex, message) {
  try {
    const key = await globalThis.crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: jwk.x, y: jwk.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    return await globalThis.crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, unhex(sigHex), te2.encode(message));
  } catch {
    return false;
  }
}
async function verifyEnvelope(bytes) {
  const envelope = JSON.parse(new TextDecoder().decode(bytes));
  const { id, digest, signatures, publicKeyJwk, ...unsigned } = envelope;
  const conflict = keyOrderConflict(unsigned);
  if (conflict) return { envelope, code: "ERR_KEY_ORDER", conflict };
  const computed = "blake3:" + blake3(te2.encode(jcs(unsigned)));
  let signatureOk = !!(signatures && publicKeyJwk) && computed === digest && await p256(publicKeyJwk, signatures.p256Hex, computed);
  const event = envelope.payload && envelope.payload.relayPayload && envelope.payload.relayPayload.event;
  if (signatureOk && event) {
    const { id: eid, digest: ed, signatureHex, publicKeyJwk: ek, ...eu } = event;
    const ec = "blake3:" + blake3(te2.encode(jcs(eu)));
    if (ec !== ed) return { envelope, digest: computed, code: "ERR_PREV_MISMATCH", why: "event digest" };
    signatureOk = !!ek && await p256(ek, signatureHex, jcs({ ...eu, digest: ec }));
  }
  return { envelope, digest: computed, signatureOk };
}

// ../afflom/verdantui/src/engine/verdantEnvelopeV2.ts
var teEnv = new TextEncoder();
function blake3JcsDigest(value) {
  return `blake3:${blake3(teEnv.encode(jcs(value)))}`;
}
var ENVELOPE_V2_SCHEMA = "verdant/envelope/2";
var HEX32_RE = /^[0-9a-f]{32}$/;
var VALID_DELIVERY_CLASSES = /* @__PURE__ */ new Set(["ephemeral", "persistent"]);
var VALID_PAYLOAD_KINDS = /* @__PURE__ */ new Set([
  "mls-ciphertext",
  "thread-event",
  "jsep-offer",
  "jsep-answer",
  "catalog-pin",
  "ack",
  "reject"
]);
function bytesToHex2(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}
function hexToBytes2(hex3) {
  const clean = hex3.trim().toLowerCase();
  if (!/^[0-9a-f]+$/.test(clean) || clean.length % 2 !== 0) {
    throw new Error("invalid hex");
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}
function envelopeKeyThumbprint(jwk) {
  if (!jwk?.x || !jwk?.y) return "";
  return `${jwk.x}.${jwk.y}`;
}
function generateReplayNonceHex() {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToHex2(bytes);
}
async function createSignedEnvelopeV2(identity, params) {
  const subtle2 = globalThis.crypto?.subtle;
  if (!subtle2) {
    throw new Error("refused: SubtleCrypto unavailable for envelope signing");
  }
  const dest = params.destinationKeyId.trim();
  if (!dest) {
    throw new Error("refused: destinationKeyId is required");
  }
  const nonceHex = (params.nonceHex ?? generateReplayNonceHex()).toLowerCase();
  if (!HEX32_RE.test(nonceHex)) {
    throw new Error("refused: nonceHex must be 16 bytes (32 lowercase hex chars)");
  }
  const now = Date.now();
  const issuedAt = new Date(now).toISOString();
  const expiresAt = typeof params.ttlMs === "number" && params.ttlMs > 0 ? new Date(now + params.ttlMs).toISOString() : void 0;
  const unsigned = {
    schema: ENVELOPE_V2_SCHEMA,
    deliveryClass: params.deliveryClass,
    payloadKind: params.payloadKind,
    senderPrismId: identity.prismId,
    destinationKeyId: dest,
    nonceHex,
    ...params.inReplyTo?.trim() ? { inReplyTo: params.inReplyTo.trim() } : {},
    issuedAt,
    ...expiresAt ? { expiresAt } : {},
    payload: params.payload
  };
  const digest = blake3JcsDigest(unsigned);
  const id = `env-${digest.slice(7, 19)}`;
  const privateKey = await subtle2.importKey(
    "jwk",
    identity.privateKeyJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  const sig = new Uint8Array(
    await subtle2.sign(
      { name: "ECDSA", hash: "SHA-256" },
      privateKey,
      new TextEncoder().encode(digest)
    )
  );
  return {
    ...unsigned,
    id,
    digest,
    signatures: {
      p256Hex: bytesToHex2(sig),
      ...params.mlDsa65Hex ? { mlDsa65Hex: params.mlDsa65Hex } : {}
    },
    publicKeyJwk: identity.publicKeyJwk
  };
}
async function verifyEnvelopeV2(raw, ctx = {}) {
  if (!raw || typeof raw !== "object") {
    return { ok: false, code: "ERR_BAD_SCHEMA", reason: "envelope must be an object" };
  }
  const obj = raw;
  if (obj.schema !== ENVELOPE_V2_SCHEMA || typeof obj.id !== "string" || !VALID_DELIVERY_CLASSES.has(String(obj.deliveryClass ?? "")) || !VALID_PAYLOAD_KINDS.has(String(obj.payloadKind ?? "")) || typeof obj.senderPrismId !== "string" || !obj.senderPrismId.startsWith("prism:") || typeof obj.destinationKeyId !== "string" || !obj.destinationKeyId.trim() || typeof obj.nonceHex !== "string" || !HEX32_RE.test(obj.nonceHex) || typeof obj.issuedAt !== "string" || !obj.payload || typeof obj.payload !== "object" || typeof obj.digest !== "string" || !obj.signatures || typeof obj.signatures !== "object" || !obj.publicKeyJwk || typeof obj.publicKeyJwk !== "object") {
    return { ok: false, code: "ERR_BAD_SCHEMA", reason: "missing or invalid envelope v2 fields" };
  }
  const env = raw;
  const now = ctx.nowMs ?? Date.now();
  if (env.expiresAt) {
    const expMs = Date.parse(env.expiresAt);
    if (!Number.isFinite(expMs) || expMs < now) {
      return { ok: false, code: "ERR_EXPIRED", reason: `envelope expired at ${env.expiresAt}` };
    }
  } else if (env.deliveryClass === "ephemeral") {
    const issuedMs = Date.parse(env.issuedAt);
    const maxAge = ctx.maxEphemeralAgeMs ?? 15 * 6e4;
    if (!Number.isFinite(issuedMs) || now - issuedMs > maxAge) {
      return { ok: false, code: "ERR_EXPIRED", reason: "ephemeral envelope exceeded max age" };
    }
  }
  if (ctx.allowedMembers && !ctx.allowedMembers.has(env.senderPrismId)) {
    return {
      ok: false,
      code: "ERR_NON_MEMBER",
      reason: `sender ${env.senderPrismId} is not an authorized member`
    };
  }
  const thumb = envelopeKeyThumbprint(env.publicKeyJwk);
  if (!thumb) {
    return { ok: false, code: "ERR_UNKNOWN_KEY", reason: "envelope missing P-256 public key coordinates" };
  }
  if (ctx.knownKeyThumbprints) {
    const pinned = ctx.knownKeyThumbprints.get(env.senderPrismId);
    if (pinned && pinned !== thumb) {
      return {
        ok: false,
        code: "ERR_UNKNOWN_KEY",
        reason: `public key mismatch for ${env.senderPrismId}`
      };
    }
    if (!pinned && ctx.requireKnownKey) {
      return {
        ok: false,
        code: "ERR_UNKNOWN_KEY",
        reason: `unknown signing key for ${env.senderPrismId}`
      };
    }
  }
  const replayKey = `${env.senderPrismId}:${env.nonceHex}`;
  if (ctx.seenNonces?.has(replayKey)) {
    return { ok: false, code: "ERR_STALE_NONCE", reason: `replayed nonce ${env.nonceHex}` };
  }
  const unsigned = {
    schema: ENVELOPE_V2_SCHEMA,
    deliveryClass: env.deliveryClass,
    payloadKind: env.payloadKind,
    senderPrismId: env.senderPrismId,
    destinationKeyId: env.destinationKeyId,
    nonceHex: env.nonceHex,
    ...env.inReplyTo !== void 0 ? { inReplyTo: env.inReplyTo } : {},
    issuedAt: env.issuedAt,
    ...env.expiresAt !== void 0 ? { expiresAt: env.expiresAt } : {},
    payload: env.payload
  };
  const conflict = keyOrderConflict(unsigned);
  if (conflict) {
    return {
      ok: false,
      code: "ERR_KEY_ORDER",
      reason: `locale-ambiguous JSON key pair (${conflict[0]}, ${conflict[1]}) refused before hashing`
    };
  }
  const expectedDigest = blake3JcsDigest(unsigned);
  const expectedId = `env-${expectedDigest.slice(7, 19)}`;
  if (env.digest !== expectedDigest || env.id !== expectedId) {
    return { ok: false, code: "ERR_DIGEST_MISMATCH", reason: "canonical BLAKE3 digest mismatch" };
  }
  const subtle2 = globalThis.crypto?.subtle;
  if (!subtle2) {
    return { ok: false, code: "ERR_BAD_SIGNATURE", reason: "SubtleCrypto unavailable" };
  }
  try {
    const key = await subtle2.importKey(
      "jwk",
      { kty: "EC", crv: "P-256", x: env.publicKeyJwk.x, y: env.publicKeyJwk.y, ext: true },
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    );
    const sigBytes = hexToBytes2(env.signatures.p256Hex);
    const sigBuf = sigBytes.buffer.slice(sigBytes.byteOffset, sigBytes.byteOffset + sigBytes.byteLength);
    const valid = await subtle2.verify(
      { name: "ECDSA", hash: "SHA-256" },
      key,
      sigBuf,
      new TextEncoder().encode(env.digest)
    );
    if (!valid) {
      return { ok: false, code: "ERR_BAD_SIGNATURE", reason: "ECDSA P-256 signature verification failed" };
    }
  } catch {
    return { ok: false, code: "ERR_BAD_SIGNATURE", reason: "malformed ECDSA P-256 signature" };
  }
  ctx.seenNonces?.add(replayKey);
  return { ok: true, envelope: env, keyThumbprint: thumb };
}

// ../afflom/verdantui/src/generated/studio/push-engine.mjs
var push_engine_exports = {};
__export(push_engine_exports, {
  HPKE_INFO: () => HPKE_INFO,
  LIVENESS: () => LIVENESS,
  MANIFEST_DEPTH: () => MANIFEST_DEPTH,
  MAX_PLAINTEXT: () => MAX_PLAINTEXT,
  RECORD_SIZE: () => RECORD_SIZE,
  TransferRefusal: () => TransferRefusal,
  b64u: () => b64u,
  chachaOpen: () => chachaOpen,
  chachaSeal: () => chachaSeal,
  cidOf: () => cidOf,
  concat: () => concat,
  decryptPush: () => decryptPush,
  encryptPush: () => encryptPush,
  equal: () => equal,
  expand: () => expand,
  extract: () => extract,
  hex: () => hex,
  hmac: () => hmac,
  i2osp: () => i2osp,
  listen: () => listen,
  openOffer: () => openOffer,
  p256Private: () => p256Private,
  receiveFile: () => receiveFile,
  sealOffer: () => sealOffer,
  setupReceiver: () => setupReceiver,
  setupSender: () => setupSender,
  sha256: () => sha256,
  unb64u: () => unb64u,
  unhex: () => unhex2,
  utf8: () => utf8,
  vapidCheck: () => vapidCheck,
  vapidHeader: () => vapidHeader,
  x25519: () => x25519,
  x25519Generate: () => x25519Generate,
  x25519Private: () => x25519Private,
  x25519Public: () => x25519Public,
  x25519PublicOf: () => x25519PublicOf
});
var enc = new TextEncoder();
var utf8 = (s) => enc.encode(s);
var concat = (...xs) => {
  const o = new Uint8Array(xs.reduce((n, x) => n + x.length, 0));
  let i = 0;
  for (const x of xs) {
    o.set(x, i);
    i += x.length;
  }
  return o;
};
var i2osp = (n, w) => {
  const o = new Uint8Array(w);
  for (let i = w - 1; i >= 0; i--) {
    o[i] = n & 255;
    n = Math.floor(n / 256);
  }
  return o;
};
var hex = (b) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
var unhex2 = (s) => Uint8Array.from(s.match(/../g) || [], (x) => parseInt(x, 16));
var b64u = (b) => {
  let s = "";
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
var unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - s.length % 4) % 4)), (c) => c.charCodeAt(0));
var equal = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
var subtle = globalThis.crypto.subtle;
var hmac = async (key, data) => new Uint8Array(await subtle.sign("HMAC", await subtle.importKey("raw", key.length ? key : new Uint8Array(32), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), data));
var extract = (salt, ikm) => hmac(salt.length ? salt : new Uint8Array(32), ikm);
var expand = async (prk, info, length) => {
  let t = new Uint8Array(0), o = new Uint8Array(0);
  for (let i = 1; o.length < length; i++) {
    t = await hmac(prk, concat(t, info, Uint8Array.of(i)));
    o = concat(o, t);
  }
  return o.slice(0, length);
};
var sha256 = async (data) => new Uint8Array(await subtle.digest("SHA-256", data));
var rotl = (v, n) => v << n | v >>> 32 - n;
var quarter = (s, a, b, c, d) => {
  s[a] = s[a] + s[b] >>> 0;
  s[d] = rotl(s[d] ^ s[a], 16) >>> 0;
  s[c] = s[c] + s[d] >>> 0;
  s[b] = rotl(s[b] ^ s[c], 12) >>> 0;
  s[a] = s[a] + s[b] >>> 0;
  s[d] = rotl(s[d] ^ s[a], 8) >>> 0;
  s[c] = s[c] + s[d] >>> 0;
  s[b] = rotl(s[b] ^ s[c], 7) >>> 0;
};
var block = (key, counter, nonce) => {
  const kv = new DataView(key.buffer, key.byteOffset, 32), nv = new DataView(nonce.buffer, nonce.byteOffset, 12);
  const st = [1634760805, 857760878, 2036477234, 1797285236, ...Array.from({ length: 8 }, (_, i) => kv.getUint32(4 * i, true)), counter >>> 0, ...Array.from({ length: 3 }, (_, i) => nv.getUint32(4 * i, true))];
  const w = st.slice();
  for (let i = 0; i < 10; i++) {
    quarter(w, 0, 4, 8, 12);
    quarter(w, 1, 5, 9, 13);
    quarter(w, 2, 6, 10, 14);
    quarter(w, 3, 7, 11, 15);
    quarter(w, 0, 5, 10, 15);
    quarter(w, 1, 6, 11, 12);
    quarter(w, 2, 7, 8, 13);
    quarter(w, 3, 4, 9, 14);
  }
  const out = new Uint8Array(64), ov = new DataView(out.buffer);
  for (let i = 0; i < 16; i++) ov.setUint32(4 * i, w[i] + st[i] >>> 0, true);
  return out;
};
var chacha20 = (key, counter, nonce, data) => {
  const out = new Uint8Array(data.length);
  for (let j = 0; j < data.length; j += 64) {
    const k = block(key, counter + j / 64, nonce);
    for (let i = j; i < Math.min(j + 64, data.length); i++) out[i] = data[i] ^ k[i - j];
  }
  return out;
};
var le = (b) => {
  let n = 0n;
  for (let i = b.length - 1; i >= 0; i--) n = n << 8n | BigInt(b[i]);
  return n;
};
var poly1305 = (key, msg) => {
  const r = le(key.slice(0, 16)) & 0x0ffffffc0ffffffc0ffffffc0fffffffn, s = le(key.slice(16, 32)), p = (1n << 130n) - 5n;
  let acc = 0n;
  for (let i = 0; i < msg.length; i += 16) {
    const c = msg.slice(i, i + 16);
    acc = (acc + le(c) + (1n << BigInt(8 * c.length))) * r % p;
  }
  acc = acc + s & (1n << 128n) - 1n;
  const out = new Uint8Array(16);
  for (let i = 0; i < 16; i++) {
    out[i] = Number(acc & 255n);
    acc >>= 8n;
  }
  return out;
};
var pad16 = (n) => new Uint8Array((16 - n % 16) % 16);
var tag = (key, nonce, aad, ct) => poly1305(block(key, 0, nonce).slice(0, 32), concat(aad, pad16(aad.length), ct, pad16(ct.length), i2osp(aad.length, 8).reverse(), i2osp(ct.length, 8).reverse()));
var chachaSeal = (key, nonce, aad, pt) => {
  const ct = chacha20(key, 1, nonce, pt);
  return concat(ct, tag(key, nonce, aad, ct));
};
var chachaOpen = (key, nonce, aad, sealed) => {
  const ct = sealed.slice(0, -16);
  if (!equal(tag(key, nonce, aad, ct), sealed.slice(-16))) throw new Error("ERR_AEAD: the ChaCha20-Poly1305 tag does not verify");
  return chacha20(key, 1, nonce, ct);
};
var PKCS8_X25519 = unhex2("302e020100300506032b656e04220420");
var x25519Private = (d) => subtle.importKey("pkcs8", concat(PKCS8_X25519, d), { name: "X25519" }, true, ["deriveBits"]);
var x25519Public = (x) => subtle.importKey("raw", x, { name: "X25519" }, true, []);
var x25519PublicOf = async (sk) => unb64u((await subtle.exportKey("jwk", sk)).x);
var x25519 = async (sk, pkRaw) => new Uint8Array(await subtle.deriveBits({ name: "X25519", public: await x25519Public(pkRaw) }, sk, 256));
var x25519Generate = async () => {
  const k = await subtle.generateKey({ name: "X25519" }, true, ["deriveBits"]);
  return { sk: k.privateKey, pk: new Uint8Array(await subtle.exportKey("raw", k.publicKey)) };
};
var HPKE_INFO = "verdant/push-subscription/1";
var KEM = concat(utf8("KEM"), i2osp(32, 2));
var SUITE = concat(utf8("HPKE"), i2osp(32, 2), i2osp(1, 2), i2osp(3, 2));
var labeledExtract = (id, salt, label, ikm) => extract(salt, concat(utf8("HPKE-v1"), id, utf8(label), ikm));
var labeledExpand = (id, prk, label, info, n) => expand(prk, concat(i2osp(n, 2), utf8("HPKE-v1"), id, utf8(label), info), n);
var sharedSecret = async (dh, kemContext) => labeledExpand(KEM, await labeledExtract(KEM, new Uint8Array(0), "eae_prk", dh), "shared_secret", kemContext, 32);
var schedule = async (ss, info) => {
  const ctx = concat(Uint8Array.of(0), await labeledExtract(SUITE, new Uint8Array(0), "psk_id_hash", new Uint8Array(0)), await labeledExtract(SUITE, new Uint8Array(0), "info_hash", info));
  const secret = await labeledExtract(SUITE, ss, "secret", new Uint8Array(0));
  return { key: await labeledExpand(SUITE, secret, "key", ctx, 32), baseNonce: await labeledExpand(SUITE, secret, "base_nonce", ctx, 12) };
};
var nonceAt = (base, seq) => {
  const n = base.slice();
  const s = i2osp(seq, 12);
  for (let i = 0; i < 12; i++) n[i] ^= s[i];
  return n;
};
var setupSender = async (pkR, info, ephemeral) => {
  const e = ephemeral || await x25519Generate();
  const ctx = await schedule(await sharedSecret(await x25519(e.sk, pkR), concat(e.pk, pkR)), info);
  return { enc: e.pk, seal: (seq, aad, pt) => chachaSeal(ctx.key, nonceAt(ctx.baseNonce, seq), aad, pt) };
};
var setupReceiver = async (skR, enc2, info) => {
  const ctx = await schedule(await sharedSecret(await x25519(skR, enc2), concat(enc2, await x25519PublicOf(skR))), info);
  return { open: (seq, aad, ct) => chachaOpen(ctx.key, nonceAt(ctx.baseNonce, seq), aad, ct) };
};
var sealOffer = async (pkR, offer) => {
  const s = await setupSender(pkR, utf8(HPKE_INFO));
  return { enc: s.enc, ct: s.seal(0, new Uint8Array(0), offer) };
};
var openOffer = async (skR, enc2, ct) => (await setupReceiver(skR, enc2, utf8(HPKE_INFO))).open(0, new Uint8Array(0), ct);
var RECORD_SIZE = 4096;
var MAX_PLAINTEXT = 3993;
var p256Public = (raw) => subtle.importKey("raw", raw, { name: "ECDH", namedCurve: "P-256" }, true, []);
var p256Secret = async (sk, pkRaw) => new Uint8Array(await subtle.deriveBits({ name: "ECDH", public: await p256Public(pkRaw) }, sk, 256));
var p256Private = (jwk) => subtle.importKey("jwk", { ...jwk, key_ops: void 0, ext: true }, { name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
var keys = async (secret, auth, uaPub, asPub, salt) => {
  const ikm = await expand(await extract(auth, secret), concat(utf8("WebPush: info\0"), uaPub, asPub), 32);
  const prk = await extract(salt, ikm);
  return { cek: await expand(prk, utf8("Content-Encoding: aes128gcm\0"), 16), nonce: await expand(prk, utf8("Content-Encoding: nonce\0"), 12) };
};
var gcm = async (k, mode, data) => new Uint8Array(await subtle[mode]({ name: "AES-GCM", iv: k.nonce }, await subtle.importKey("raw", k.cek, "AES-GCM", false, [mode]), data));
var encryptPush = async (uaPub, auth, plaintext, sender, salt) => {
  if (plaintext.length > MAX_PLAINTEXT) throw new Error("ERR_SPLIT: over 3993 B of plaintext, so the entry goes as CID-addressed chunks");
  const as = sender || await subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]).then(async (k2) => ({ sk: k2.privateKey, pk: new Uint8Array(await subtle.exportKey("raw", k2.publicKey)) }));
  const s = salt || globalThis.crypto.getRandomValues(new Uint8Array(16));
  const k = await keys(await p256Secret(as.sk, uaPub), auth, uaPub, as.pk, s);
  return concat(s, i2osp(RECORD_SIZE, 4), Uint8Array.of(as.pk.length), as.pk, await gcm(k, "encrypt", concat(plaintext, Uint8Array.of(2))));
};
var decryptPush = async (ua, auth, body) => {
  const salt = body.slice(0, 16), idlen = body[20], asPub = body.slice(21, 21 + idlen);
  const p = await gcm(await keys(await p256Secret(ua.sk, asPub), auth, ua.pk, asPub, salt), "decrypt", body.slice(21 + idlen));
  let i = p.length - 1;
  while (i >= 0 && p[i] === 0) i--;
  if (p[i] !== 2) throw new Error("ERR_BAD_DELIMITER: the plaintext does not end with padding delimiter 2");
  return p.slice(0, i);
};
var json64 = (o) => b64u(utf8(JSON.stringify(o)));
var vapidHeader = async (sk, pkRaw, endpoint, subject, now) => {
  const t = json64({ typ: "JWT", alg: "ES256" }) + "." + json64({ aud: new URL(endpoint).origin, exp: now + 43200, sub: subject });
  const sig = new Uint8Array(await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, sk, utf8(t)));
  return `vapid t=${t}.${b64u(sig)}, k=${b64u(pkRaw)}`;
};
var vapidCheck = async (header, endpoint, boundKey, now) => {
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(header);
  if (!m) throw new Error("ERR_BAD_VAPID: no vapid t= and k= parameters");
  if (m[4] !== boundKey) throw new Error("ERR_VAPID_MISMATCH: the sender key is not the key the channel is restricted to");
  const claims = JSON.parse(new TextDecoder().decode(unb64u(m[2])));
  if (claims.aud !== new URL(endpoint).origin) throw new Error("ERR_VAPID_AUDIENCE: aud is not the origin of the push resource");
  if (!(claims.exp > now && claims.exp <= now + 86400)) throw new Error("ERR_VAPID_EXPIRY: exp is past or more than 24 hours ahead");
  const pk = await subtle.importKey("raw", unb64u(m[4]), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  if (!await subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pk, unb64u(m[3]), utf8(m[1] + "." + m[2]))) throw new Error("ERR_BAD_SIGNATURE: the VAPID JWT signature does not verify");
  return claims;
};
var B32 = "abcdefghijklmnopqrstuvwxyz234567";
var base32 = (b) => {
  let bits = 0, v = 0, o = "";
  for (const x of b) {
    v = v << 8 | x;
    bits += 8;
    while (bits >= 5) {
      o += B32[v >>> bits - 5 & 31];
      bits -= 5;
    }
  }
  if (bits) o += B32[v << 5 - bits & 31];
  return o;
};
var cidOf = async (bytes) => "b" + base32(concat(Uint8Array.of(1, 85, 18, 32), await sha256(bytes)));
var LIVENESS = { pingMs: 45e3, pongMs: 1e4, silenceMs: 6e4, ageMs: 6e5, jitterMs: 6e4 };
var listen = (opts) => {
  const L = { ...LIVENESS, ...opts.liveness || {} }, state = opts.state, seen = /* @__PURE__ */ new Set();
  let ws = null, timers = [], last = 0, opened = 0, waitingPong = false, stopped = false;
  const clear = () => {
    timers.forEach(clearTimeout);
    timers.forEach(clearInterval);
    timers = [];
  };
  const probe = (why) => {
    clear();
    if (opts.onProbe) opts.onProbe(why);
    try {
      ws && ws.close();
    } catch (e) {
    }
    ws = null;
    if (!stopped) timers.push(setTimeout(open, 0));
  };
  const open = () => {
    ws = opts.connect(opts.url || "wss://push.services.mozilla.com/");
    opened = Date.now();
    last = opened;
    waitingPong = false;
    ws.onopen = () => ws.send(JSON.stringify({ messageType: "hello", use_webpush: true, uaid: state.uaid || "", channelIDs: Object.values(state.channels).map((c) => c.id), broadcasts: {} }));
    ws.onclose = () => {
      if (ws) probe("closed");
    };
    ws.onmessage = async (m) => {
      last = Date.now();
      const text = typeof m.data === "string" ? m.data : new TextDecoder().decode(m.data);
      if (text === "{}") {
        waitingPong = false;
        return;
      }
      const j = JSON.parse(text);
      if (j.messageType === "hello") {
        if (state.uaid && j.uaid !== state.uaid) state.channels = {};
        state.uaid = j.uaid;
        if (opts.onHello) opts.onHello(j);
        return;
      }
      if (j.messageType !== "notification") return;
      ws.send(JSON.stringify({ messageType: "ack", updates: [{ channelID: j.channelID, version: j.version, code: 100 }] }));
      const ch = Object.values(state.channels).find((c) => c.id === j.channelID);
      if (!ch) return;
      const block2 = await decryptPush(ch.ua, ch.auth, unb64u(j.data));
      const cid = await cidOf(block2);
      const duplicate = seen.has(cid);
      seen.add(cid);
      if (opts.onBlock) await opts.onBlock({ cid, block: block2, duplicate, channel: ch.id });
    };
    const cap = L.ageMs - L.jitterMs + Math.floor(Math.random() * 2 * L.jitterMs);
    timers.push(setInterval(() => {
      const now = Date.now();
      if (waitingPong) return probe("pong-missed");
      if (now - last > L.silenceMs) return probe("silence");
      if (now - opened > cap) return probe("age");
      waitingPong = true;
      ws.send("{}");
      timers.push(setTimeout(() => {
        if (waitingPong) probe("pong-missed");
      }, L.pongMs));
    }, L.pingMs));
  };
  open();
  return { stop: () => {
    stopped = true;
    clear();
    try {
      ws && ws.close();
    } catch (e) {
    }
    ws = null;
  } };
};
var MANIFEST_DEPTH = 3;
var TransferRefusal = class extends Error {
  constructor(code, why) {
    super("refused " + code + ": " + why);
    this.code = code;
  }
};
var isManifest = (b) => {
  try {
    const m = JSON.parse(new TextDecoder().decode(b));
    return m && m.schema === "verdant/file-manifest/1" && Array.isArray(m.chunks) ? m : null;
  } catch {
    return null;
  }
};
async function gunzip(bytes) {
  try {
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
  } catch {
    throw new TransferRefusal("ERR_BAD_ENCODING", "the gzip bytes do not decode (RFC 1952)");
  }
}
async function assemble(m, inboxBlock, depth) {
  const parts = [];
  for (const [i, c] of m.chunks.entries()) {
    const b = await inboxBlock(c);
    if (!b) throw new TransferRefusal("ERR_MISSING_CHUNK", "chunk " + i + " of " + m.chunks.length + " at manifest level " + depth + ", " + c + ", is not in the push inbox");
    if (await cidOf(b) !== c) throw new TransferRefusal("ERR_CID_MISMATCH", "chunk " + i + " at manifest level " + depth + " does not hash to " + c);
    parts.push(b);
  }
  const file = concat(...parts);
  const whole = m.fileCid ?? m.cid;
  if (await cidOf(file) !== whole) throw new TransferRefusal("ERR_CID_MISMATCH", "the bytes of manifest level " + depth + " do not hash to its " + (m.fileCid !== void 0 ? "fileCid" : "cid"));
  if (file.length !== m.size || hex(await sha256(file)) !== m.sha256) throw new TransferRefusal("ERR_SHA256_MISMATCH", "the bytes of manifest level " + depth + " do not match its size and sha256");
  if (m.wrapsManifest) {
    if (depth >= MANIFEST_DEPTH) throw new TransferRefusal("ERR_MANIFEST_DEPTH", "a manifest wraps manifests more than " + MANIFEST_DEPTH + " levels deep");
    const inner = isManifest(file);
    if (!inner) throw new TransferRefusal("ERR_BAD_BLOCK", "manifest level " + depth + " wraps bytes that are no verdant/file-manifest/1");
    return assemble(inner, inboxBlock, depth + 1);
  }
  if (m.contentEncoding !== void 0) {
    if (m.contentEncoding !== "gzip") throw new TransferRefusal("ERR_BAD_ENCODING", m.contentEncoding + " is no content encoding of the push inbox, which is gzip");
    const plain = await gunzip(file);
    if (plain.length !== m.uncompressedSize || hex(await sha256(plain)) !== m.uncompressedSha256) throw new TransferRefusal("ERR_SHA256_MISMATCH", "the decoded bytes do not match uncompressedSize and uncompressedSha256");
    return plain;
  }
  return file;
}
async function receiveFile(cid, inboxBlock) {
  const block2 = await inboxBlock(cid);
  if (!block2) throw new TransferRefusal("ERR_MISSING_SOURCE", cid + " names no block of the push inbox");
  if (await cidOf(block2) !== cid) throw new TransferRefusal("ERR_CID_MISMATCH", "the block does not hash to " + cid);
  const m = isManifest(block2);
  return m ? assemble(m, inboxBlock, 1) : block2;
}

// ../afflom/verdantui/src/engine/prismIpnsRead.ts
var HOST_ORIGIN = "https://afflom.github.io";
var RECORD_MIME = "application/vnd.ipfs.ipns-record";
var MAX_RECORD_BYTES = 10 * 1024;
async function readPrismIpnsRecord(gateway, name, timeoutMs = 14e3) {
  if (typeof window === "undefined" || window.top !== window || window.location.origin !== HOST_ORIGIN || !window.location.pathname.startsWith("/VerdantUI/") || window.document.documentElement.dataset.prismIpnsBridge !== "1") return null;
  const requestId = crypto.randomUUID();
  const msg = await new Promise((resolve, reject) => {
    function done() {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
    }
    function onMessage(event) {
      const data = event.data;
      if (event.source !== window || event.origin !== HOST_ORIGIN || data?.source !== "prism-extension" || data.type !== "prism-ipns-result" || data.requestId !== requestId || data.gateway !== gateway || data.name !== name) return;
      done();
      resolve(data);
    }
    const timer = setTimeout(() => {
      done();
      resolve(null);
    }, timeoutMs);
    window.addEventListener("message", onMessage);
    try {
      window.postMessage({ source: "verdant-ui", type: "prism-ipns-read", requestId, gateway, name }, HOST_ORIGIN);
    } catch (err) {
      done();
      reject(err);
    }
  });
  if (msg === null || msg.error === "disabled" || msg.error === "bridge-unavailable") return null;
  if (msg.ok !== true) {
    if (Number.isInteger(msg.status) && Number(msg.status) >= 400 && Number(msg.status) <= 599) {
      return new Response(null, { status: Number(msg.status) });
    }
    const status = typeof msg.status === "number" && msg.status > 0 ? `HTTP ${msg.status}: ` : "";
    throw new Error(status + (typeof msg.error === "string" ? msg.error : "Prism IPNS read failed"));
  }
  if (msg.status !== 200 || typeof msg.contentType !== "string" || msg.contentType.split(";")[0].trim().toLowerCase() !== RECORD_MIME || typeof msg.recordBase64 !== "string" || !msg.recordBase64.length || msg.recordBase64.length > 4 * Math.ceil(MAX_RECORD_BYTES / 3)) {
    throw new Error("Invalid Prism IPNS record response");
  }
  const bytes = Uint8Array.from(atob(msg.recordBase64), (c) => c.charCodeAt(0));
  if (bytes.byteLength > MAX_RECORD_BYTES) throw new Error("Oversize Prism IPNS record");
  return new Response(bytes, { headers: { "Content-Type": RECORD_MIME } });
}

// ../afflom/verdantui/model/verdant-bootstrap.json
var verdant_bootstrap_default = {
  schema: "verdant-ui/bootstrap-manifest/1",
  purpose: "Authoritative Verdant ecosystem bootstrap participation manifest \u2014 names the Verdant kernel, Verdant Studio, VerdantUI, and Verdant-hosted dependency capsules by canonical stitch://verdant/ URIs so browsers, phones, and local hosts verify, hold, and exchange shards together.",
  packages: [
    {
      name: "stitch://verdant/engine",
      role: "verdant-kernel",
      repository: "afflom/verdant-engine",
      version: "2.22.4",
      capsuleKappa: "fe3f010acf39f7d6918c7729bcc4a0daf2c33b28dc831af4756670f9e5c9913c",
      capsuleByteLen: 917172,
      dataShardsK: 4,
      totalShardsN: 8,
      pinRelays: [
        "https://cdn.jsdelivr.net/gh/afflom/verdant-engine@stitch-mirror/v2.22.4/frame-pin.json",
        "https://raw.githubusercontent.com/afflom/verdant-engine/stitch-mirror/v2.22.4/frame-pin.json"
      ],
      shardRelays: [
        "https://cdn.jsdelivr.net/gh/afflom/verdant-engine@stitch-mirror/v2.22.4/shards",
        "https://raw.githubusercontent.com/afflom/verdant-engine/stitch-mirror/v2.22.4/shards",
        "https://afflom.github.io/verdant-engine/stitch/v2.22.4/shards"
      ],
      serviceParts: ["studio", "catalogs", "demo", "docs"],
      mirrors: [
        "https://github.com/afflom/verdant-engine",
        "https://afflom.github.io/verdant-engine/"
      ]
    },
    {
      name: "stitch://verdant/studio",
      role: "verdant-studio",
      repository: "afflom/verdant-studio",
      commit: "77a336569643eb51316d31cdfa6d34bc176b53bd",
      mirrors: [
        "https://github.com/afflom/verdant-studio"
      ]
    },
    {
      name: "stitch://verdant/verdant-ui",
      role: "verdant-ui-kernel",
      repository: "afflom/VerdantUI",
      pinUrl: "./verdant-pin.json",
      servicePinsUrl: "./generated/service-pins.json",
      shardBaseUrl: "./shards",
      serviceParts: ["holo", "models", "toolchain"],
      mirrors: [
        "https://github.com/afflom/VerdantUI",
        "https://afflom.github.io/VerdantUI/"
      ]
    }
  ],
  dependencies: [
    {
      name: "stitch://verdant/deps/uor-matmul",
      sourceRepository: "UOR-Foundation/uor-matmul",
      capsuleKappa: "fed21010ac9f3f0e116f55eefc0df9cf0b04d7c9eb2f59abfa0b5ddc09706495",
      commit: "c00aa3bb34bdc7e8b0348879b5c32b4e842b1c4a",
      crates: ["uor-matmul", "uor-matmul-codec", "uor-matmul-core", "uor-matmul-gemm", "uor-matmul-kernels"]
    },
    {
      name: "stitch://verdant/deps/uor-compression",
      sourceRepository: "UOR-Foundation/compression",
      capsuleKappa: "fd7fec1fef86bd6fec928321eed8b3baee5d6460925c3e9eb02f2fccc6fb89f6",
      commit: "88bfaf1d7ff1709b65c923966a009c9078720665",
      crates: ["uorc", "uorc_compress", "uorc_decompress", "uorc_search"]
    },
    {
      name: "stitch://verdant/deps/prismpm",
      sourceRepository: "UOR-Foundation/prismpm",
      capsuleKappa: "f97457b0afe8cb56d2de64186e214d8f904a36eb56bad81ab9e17717d3c5800e",
      commit: "67ba3a17656fae808cfa9e6b7419591e35c977c6",
      artifacts: ["lean-kernel.mjs", "lean-kernel.wasm.gz", "base.ndjson.gz"]
    },
    {
      name: "stitch://verdant/deps/lexlean",
      sourceRepository: "UOR-Foundation/lexlean",
      capsuleKappa: "c684c1e36314d5fc2a67674db46707c130e50fd65d0eeba2f8cb8dffdc061155",
      commit: "9ba600d071b2bfa6ca990fd38d92a4c47fa9d39c",
      artifacts: ["lexlean-9ba600d.wasm.gz"]
    },
    {
      name: "stitch://verdant/vtensor",
      sourceRepository: "afflom/vTensor",
      role: "ggml-wasm-simd-provider"
    }
  ],
  transportRoutes: [
    {
      id: "delegated-ipfs",
      label: "Public Directory (delegated-ipfs.dev)",
      url: "https://delegated-ipfs.dev",
      kind: "delegated-routing",
      operations: ["ipns:read", "ipns:write", "providers:read"],
      failureDomain: "shipyard-delegated-routing",
      throttleScope: "scope:delegated-ipfs.dev",
      operator: "IPFS Shipyard",
      evidencedWrite: true,
      authorized: true,
      policyAllowed: true
    },
    {
      id: "dweb-link",
      label: "Public Gateway (dweb.link)",
      url: "https://dweb.link",
      kind: "trustless-gateway",
      operations: ["ipns:read", "car:read", "block:read"],
      failureDomain: "protocol-labs-kubo-gateway",
      throttleScope: "scope:dweb.link",
      operator: "Protocol Labs",
      evidencedWrite: false,
      authorized: true,
      policyAllowed: true
    },
    {
      id: "trustless-gateway",
      label: "Public Gateway (trustless-gateway.link)",
      url: "https://trustless-gateway.link",
      kind: "trustless-gateway",
      operations: ["ipns:read", "car:read", "block:read"],
      failureDomain: "web3-storage-trustless",
      throttleScope: "scope:trustless-gateway.link",
      operator: "Web3.Storage",
      evidencedWrite: false,
      authorized: true,
      policyAllowed: true
    },
    {
      id: "inbrowser-link",
      label: "Public Gateway (inbrowser.link)",
      url: "https://inbrowser.link",
      kind: "trustless-gateway",
      operations: ["ipns:read", "car:read"],
      failureDomain: "helia-service-worker",
      throttleScope: "scope:inbrowser.link",
      operator: "IPFS Helia",
      evidencedWrite: false,
      authorized: true,
      policyAllowed: true
    }
  ],
  ipfsGatewayVerificationPolicy: {
    minVerifiedRoutes: 2
  }
};

// ../afflom/verdantui/src/engine/verdantGatewayRegistry.ts
var RFC8032_TEST1_PUBLIC_KEY = new Uint8Array(
  "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a".match(/../g).map((h) => parseInt(h, 16))
);
function evaluateGatewayRouteDecision(facts) {
  if (facts.scopeDenied) return "deny";
  if (facts.routeAuthorized && facts.operationSupported && facts.cooldownElapsed) return "eligible";
  return "skip";
}
function evaluateGatewayMailboxDecision(facts) {
  if (facts.otherEventReserved) return "waitForMailbox";
  if (facts.verifiedCommittedRecord) return "commitCheckpointAndRelease";
  if (facts.verifiedSafeCurrentParent && facts.priorAttemptFenced && facts.reservedRecordSuperseded) {
    return "reprepareSameEventUnderReservation";
  }
  if (facts.outcomeUnknown && facts.verifiedSafeCurrentParent && facts.sameReservedRecord) {
    return "retryIdenticalRecordUnderReservation";
  }
  if (facts.outcomeUnknown) return "keepReservationAndReconcile";
  if (facts.reservationOwned && facts.preparedBytesPersisted) return "publishReservedRecord";
  if (facts.reservationOwned) return "prepareReservedRecord";
  return "reserveAndReadVerifiedParent";
}
function normalizeTransportRouteUrl(rawUrl) {
  return rawUrl.trim().replace(/\/+$/, "");
}
function selectEligibleIpnsWriters(routes, opts) {
  const nowMs = opts?.nowMs ?? Date.now();
  const op = opts?.operation ?? "ipns:write";
  const eligible = [];
  const skipped = [];
  let anyScopeDenied = false;
  for (const route of routes) {
    const scopeReason = route.policyAllowed === false ? "policy-disabled" : getScopePolicyDenialReason(route.url, route.throttleScope);
    const scopeDenied = scopeReason !== null;
    if (scopeDenied) anyScopeDenied = true;
    const cooldownMs = getRouteCooldownRemainingMs(route.url, route.throttleScope, nowMs);
    const decision = evaluateGatewayRouteDecision({
      scopeDenied,
      routeAuthorized: route.authorized !== false,
      operationSupported: Array.isArray(route.operations) && route.operations.includes(op) && (op !== "ipns:write" || route.evidencedWrite !== false),
      cooldownElapsed: cooldownMs <= 0
    });
    if (decision === "eligible") {
      eligible.push(route);
    } else {
      skipped.push({
        route,
        decision,
        cooldownRemainingMs: cooldownMs,
        reason: scopeDenied ? `scope denied (${scopeReason})` : cooldownMs > 0 ? `cooldown active (${Math.ceil(cooldownMs / 1e3)}s remaining)` : "unauthorized or unsupported operation"
      });
    }
  }
  return { eligible, skipped, scopeDenied: anyScopeDenied && eligible.length === 0 };
}
var IPNS_READ_VIA_BROWSER = "verdantui";
function ipnsRecordReadUrl(routingBase, ipnsName, via = IPNS_READ_VIA_BROWSER) {
  return `${routingBase.replace(/\/+$/, "")}/routing/v1/ipns/${encodeURIComponent(ipnsName)}?via=${encodeURIComponent(via)}`;
}
var IPNS_HEAD_WINDOW_MS = 3e4;
function ipnsHeadReadUrl(routingBase, ipnsName, via = IPNS_READ_VIA_BROWSER, nowMs = Date.now()) {
  return `${ipnsRecordReadUrl(routingBase, ipnsName, via)}&w=${Math.floor(nowMs / IPNS_HEAD_WINDOW_MS)}`;
}
function parseModelTransportRoutes() {
  const rawList = verdant_bootstrap_default.transportRoutes;
  if (!Array.isArray(rawList)) return [];
  return rawList.filter((r) => Boolean(r && typeof r.url === "string" && r.url.trim()));
}
var MODEL_TRANSPORT_ROUTES = Object.freeze(parseModelTransportRoutes());
var DEFAULT_BOOTSTRAP_IPNS_ROUTING_URL = (() => {
  const firstWriter = MODEL_TRANSPORT_ROUTES.find(
    (r) => r.kind === "delegated-routing" && r.operations.includes("ipns:write")
  );
  return normalizeTransportRouteUrl(firstWriter?.url ?? "");
})();
var DEFAULT_BOOTSTRAP_TRUSTLESS_GATEWAY_URL = (() => {
  const firstRead = MODEL_TRANSPORT_ROUTES.find((r) => r.kind === "trustless-gateway");
  return normalizeTransportRouteUrl(firstRead?.url ?? "");
})();
var DEFAULT_VERDANT_GATEWAYS = Object.freeze(
  MODEL_TRANSPORT_ROUTES.filter(
    (r) => r.kind === "app-site" || r.kind === "trustless-gateway" || r.kind === "delegated-routing"
  ).map((r) => ({
    id: r.id,
    label: r.label ?? r.id,
    url: normalizeTransportRouteUrl(r.url),
    kind: r.kind,
    builtIn: true
  }))
);
function resolveBootstrapIpnsWriteRoutes(customRoutes) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  const pushRoute = (r) => {
    const key = normalizeTransportRouteUrl(r.url);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ ...r, url: key });
  };
  for (const item of customRoutes ?? []) {
    if (typeof item === "string") {
      const clean = normalizeTransportRouteUrl(item);
      if (!clean) continue;
      let domain = clean;
      try {
        domain = `host:${new URL(clean).hostname.toLowerCase()}`;
      } catch {
      }
      pushRoute({
        id: `custom-${out.length}`,
        url: clean,
        kind: "delegated-routing",
        operations: ["ipns:read", "ipns:write"],
        failureDomain: domain,
        throttleScope: `scope:${domain}`,
        evidencedWrite: true,
        authorized: true,
        policyAllowed: true
      });
    } else if (item && typeof item.url === "string") {
      pushRoute(item);
    }
  }
  for (const r of MODEL_TRANSPORT_ROUTES) {
    if ((r.kind === "delegated-routing" || r.kind === "open-mailbox") && r.operations.includes("ipns:write")) {
      pushRoute(r);
    }
  }
  return out;
}
async function raceGatewaysForNewestIpnsRecord(ipnsName, gateways, options) {
  const fetchImpl = options?.fetchImpl ?? globalThis.fetch.bind(globalThis);
  const timeoutMs = options?.timeoutMs ?? 5e3;
  const refusedGateways = [];
  const validCandidates = [];
  if (options?.cached?.recordBytes) {
    const cacheLabel = options.cached.gatewayUrl ?? "cache";
    const cachedDec = await verifyAndDecodeIpnsV2Record(ipnsName, options.cached.recordBytes);
    if (cachedDec.ok && cachedDec.value && Number.isFinite(cachedDec.sequence)) {
      validCandidates.push({
        gatewayUrl: cacheLabel,
        source: "cache",
        sequence: Number(cachedDec.sequence),
        value: cachedDec.value,
        record: cachedDec,
        rawBytes: options.cached.recordBytes,
        latencyMs: 0
      });
    } else {
      refusedGateways.push({
        url: cacheLabel,
        reason: `cached record failed revalidation: ${cachedDec.reason ?? "invalid IPNS V2 record"}`
      });
    }
  }
  await Promise.all(
    gateways.map(async (gw) => {
      const base = gw.url.replace(/\/+$/, "");
      const cooldownMs = getGatewayCooldownRemainingMs(base);
      if (cooldownMs > 0) {
        refusedGateways.push({
          url: base,
          reason: `HTTP 429 cooldown active (${Math.ceil(cooldownMs / 1e3)}s remaining)`
        });
        return;
      }
      const endpoint = gw.kind === "trustless-gateway" ? `${base}/ipns/${encodeURIComponent(ipnsName)}?format=ipns-record` : ipnsHeadReadUrl(base, ipnsName);
      const t0 = performance.now();
      const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
      let timer;
      try {
        const builtIn = DEFAULT_VERDANT_GATEWAYS.find((entry) => entry.url === base && entry.kind === gw.kind);
        let res = builtIn ? await readPrismIpnsRecord(new URL(base).hostname, ipnsName, options?.timeoutMs) : null;
        if (res === null) {
          if (ctrl) timer = setTimeout(() => ctrl.abort(), timeoutMs);
          res = await fetchImpl(endpoint, {
            headers: { Accept: "application/vnd.ipfs.ipns-record" },
            cache: "no-store",
            ...ctrl ? { signal: ctrl.signal } : {}
          });
        }
        const latencyMs = Math.max(1, Math.round(performance.now() - t0));
        if (res.status === 429) {
          const recordedMs = markGatewayRateLimited(base, res.headers?.get?.("Retry-After") ?? null);
          refusedGateways.push({
            url: base,
            reason: `HTTP 429 (cooldown ${Math.ceil(recordedMs / 1e3)}s)`
          });
          return;
        }
        if (!res.ok) {
          refusedGateways.push({ url: base, reason: `HTTP ${res.status}` });
          return;
        }
        clearGatewayCooldown(base);
        const bytes = new Uint8Array(await res.arrayBuffer());
        const decoded = await verifyAndDecodeIpnsV2Record(ipnsName, bytes);
        if (!decoded.ok || !decoded.value || !Number.isFinite(decoded.sequence)) {
          refusedGateways.push({
            url: base,
            reason: decoded.reason ?? "IPNS V2 Ed25519 verification failed"
          });
          return;
        }
        validCandidates.push({
          gatewayUrl: base,
          source: "gateway",
          sequence: Number(decoded.sequence),
          value: decoded.value,
          record: decoded,
          rawBytes: bytes,
          latencyMs
        });
      } catch (err) {
        refusedGateways.push({
          url: base,
          reason: err instanceof Error ? err.message : "fetch failed"
        });
      } finally {
        if (timer) clearTimeout(timer);
      }
    })
  );
  if (validCandidates.length === 0) {
    return {
      winner: null,
      verifiedCount: 0,
      conflictAtHighestSequence: false,
      conflictingValues: [],
      staleGateways: [],
      refusedGateways
    };
  }
  const maxSeq = validCandidates.reduce((m, c) => Math.max(m, c.sequence), -1);
  const atMaxSeq = validCandidates.filter((c) => c.sequence === maxSeq);
  const distinctValues = Array.from(new Set(atMaxSeq.map((c) => c.value)));
  if (distinctValues.length > 1) {
    return {
      winner: null,
      verifiedCount: validCandidates.length,
      conflictAtHighestSequence: true,
      conflictingValues: distinctValues,
      conflictingRecords: distinctValues.slice(0, 2).map((value) => atMaxSeq.find((c) => c.value === value).rawBytes),
      staleGateways: validCandidates.filter((c) => c.sequence < maxSeq && c.source === "gateway").map((c) => ({ url: c.gatewayUrl, sequence: c.sequence })),
      refusedGateways
    };
  }
  atMaxSeq.sort((a, b) => {
    if (a.source !== b.source) return a.source === "gateway" ? -1 : 1;
    return a.latencyMs - b.latencyMs;
  });
  const chosen = atMaxSeq[0];
  const confirmingGateways = Array.from(
    new Set(atMaxSeq.filter((c) => c.source === "gateway").map((c) => c.gatewayUrl))
  );
  const staleGateways = validCandidates.filter((c) => c.sequence < maxSeq && c.source === "gateway").map((c) => ({ url: c.gatewayUrl, sequence: c.sequence }));
  return {
    winner: {
      gatewayUrl: chosen.gatewayUrl,
      source: chosen.source,
      sequence: chosen.sequence,
      value: chosen.value,
      record: chosen.record,
      rawBytes: chosen.rawBytes,
      latencyMs: chosen.latencyMs,
      confirmingGateways,
      pointerVerifiedOnly: true
    },
    verifiedCount: validCandidates.length,
    conflictAtHighestSequence: false,
    conflictingValues: [],
    staleGateways,
    refusedGateways
  };
}

// ../afflom/verdantui/src/generated/studio/history-identity.mjs
var Refusal = class extends Error {
  constructor(code, why) {
    super("refused " + code + ": " + why);
    this.code = code;
  }
};
var te3 = new TextEncoder();
var unb64u2 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
var N = BigInt("0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551");
var SALT = te3.encode("verdant/agent-key-derivation/1");
async function hk(ikm, info) {
  const k = await globalThis.crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await globalThis.crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: SALT, info: te3.encode(info) }, k, 256));
}
var hexOf = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
var PKCS8 = { X25519: "302e020100300506032b656e04220420", Ed25519: "302e020100300506032b657004220420" };
var pk8 = (prefix, d) => Uint8Array.from([...prefix.match(/../g).map((h) => parseInt(h, 16)), ...d]);
var P256_PKCS8 = "3041020100301306072a8648ce3d020106082a8648ce3d030107042730250201010420";
async function deriveKeys(root) {
  const ikm = unb64u2(root.privateKeyJwk.d);
  const j = root.privateKeyJwk;
  const sc = BigInt("0x" + (hexOf(ikm) || "0"));
  if (ikm.length !== 32 || sc <= 0n || sc >= N) throw new Error("the root private key is no P-256 scalar");
  await globalThis.crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", d: j.d, x: j.x, y: j.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  let vapid;
  for (let i = 0; ; i++) {
    const b = await hk(ikm, "vapid/" + i);
    const d = BigInt("0x" + hexOf(b));
    if (d > 0n && d < N) {
      const k = await globalThis.crypto.subtle.importKey("pkcs8", pk8(P256_PKCS8, b), { name: "ECDSA", namedCurve: "P-256" }, true, ["sign"]);
      vapid = await globalThis.crypto.subtle.exportKey("jwk", k);
      break;
    }
  }
  const x = await globalThis.crypto.subtle.importKey("pkcs8", pk8(PKCS8.X25519, await hk(ikm, "hpke-push-subscription")), { name: "X25519" }, true, ["deriveBits"]);
  const e = await globalThis.crypto.subtle.importKey("pkcs8", pk8(PKCS8.Ed25519, await hk(ikm, "ipns-mailbox")), { name: "Ed25519" }, true, ["sign"]);
  return { vapid, hpke: await globalThis.crypto.subtle.exportKey("jwk", x), ipns: await globalThis.crypto.subtle.exportKey("jwk", e) };
}
async function loadIdentity(custody, otherLayers = [], storage = globalThis.navigator && globalThis.navigator.storage) {
  let root = null;
  try {
    root = await custody.get("verdant/root-identity/1");
  } catch {
    root = null;
  }
  let persisted = false;
  try {
    persisted = !!(storage && await storage.persist());
  } catch {
    persisted = false;
  }
  if (!root || !root.prismId || !root.privateKeyJwk || !root.privateKeyJwk.d)
    throw new Refusal("ERR_ROOT_IDENTITY_UNAVAILABLE", "the root Prism identity cannot be loaded from custody, so no identity is active and none is minted; recover it from the offline recovery file or a linked device");
  for (const layer of otherLayers) {
    const found = await layer.transportKeys();
    if (found && found.length) throw new Refusal("ERR_SPLIT_KEY_STORAGE", "transport keys are held in " + layer.name + ", apart from the root identity, so a reset of either could split them");
  }
  let derived;
  try {
    derived = await deriveKeys(root);
  } catch {
    throw new Refusal("ERR_ROOT_IDENTITY_UNAVAILABLE", "the root identity record is corrupt, its private key is no P-256 scalar, so no identity is active and none is minted; recover it from the offline recovery file or a linked device");
  }
  return { prismId: root.prismId, linked: [root.prismId, ...root.linked || []], keys: { ...derived, ...root.boundKeys || {} }, bound: Object.keys(root.boundKeys || {}), persisted };
}
var ROOT3 = "verdant/root-identity/1";
var LEGACY = { identity: ["verdant-ui:device-identity:v1", "verdant_browser_prism_identity_v1"], mailbox: "verdant_public_ipns_mailbox_v1", history: "verdant_messaging_platform_v1" };
var parse = (s) => {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};
async function fingerprint(jwk) {
  return hexOf(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", te3.encode(JSON.stringify({ x: jwk.x, y: jwk.y }))))).slice(0, 8);
}
async function mintRoot(slug = "") {
  const kp = await globalThis.crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const privateKeyJwk = await globalThis.crypto.subtle.exportKey("jwk", kp.privateKey);
  const fp = await fingerprint(privateKeyJwk);
  const clean = typeof slug === "string" ? slug.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "") : "";
  return { schema: ROOT3, prismId: clean ? "prism:" + clean + "-" + fp : "prism:" + fp, privateKeyJwk, linked: [], boundKeys: {} };
}
async function bootIdentity({ custody, legacy, chainSigner = null, threadsHeld = false, storage, slug = "" }) {
  let root = null;
  try {
    root = await custody.get(ROOT3);
  } catch {
    root = null;
  }
  const records = LEGACY.identity.map((k) => parse(legacy.getItem(k))).filter((r) => r && typeof r.prismId === "string" && r.prismId.startsWith("prism:") && r.privateKeyJwk);
  const mailbox = parse(legacy.getItem(LEGACY.mailbox));
  const mailboxHeld = !!(mailbox && mailbox.keypair && String(mailbox.keypair.ipnsName || "").startsWith("k51"));
  const legacyLayer = { name: "localStorage", transportKeys: async () => parse(legacy.getItem(LEGACY.mailbox)) ? ["ipns"] : [] };
  if (root) return { ...await loadIdentity(custody, [legacyLayer], storage), boot: "loaded" };
  if (records.length) {
    const ids = [...new Set(records.map((r) => r.prismId))];
    const pick = chainSigner && ids.includes(chainSigner) ? chainSigner : ids.length === 1 ? ids[0] : null;
    if (!pick) throw new Refusal("ERR_ROOT_IDENTITY_UNAVAILABLE", "the legacy records name " + ids.join(" and ") + " and no held mailbox chain is signed by one of them, so none is chosen and none is minted; link them from a device that holds the root");
    const chosen = records.find((r) => r.prismId === pick);
    const rec = { schema: ROOT3, prismId: pick, privateKeyJwk: chosen.privateKeyJwk, linked: ids.filter((i) => i !== pick), boundKeys: mailboxHeld ? { ipns: mailbox.keypair, ipnsSequence: mailbox.sequence || 0 } : {} };
    await custody.put(ROOT3, rec);
    for (const k of [...LEGACY.identity, LEGACY.mailbox]) legacy.removeItem(k);
    return { ...await loadIdentity(custody, [legacyLayer], storage), boot: "migrated" };
  }
  if (!mailboxHeld && !threadsHeld) {
    await custody.put(ROOT3, await mintRoot(slug));
    return { ...await loadIdentity(custody, [legacyLayer], storage), boot: "minted" };
  }
  throw new Refusal("ERR_ROOT_IDENTITY_UNAVAILABLE", "this profile holds a mailbox key or threads but no root identity, so no identity is minted in its place; recover it from the offline recovery file or a linked device");
}

// ../afflom/verdantui/src/engine/verdantRootIdentity.ts
var IDB_NAME = "verdant-root-custody-v1";
var IDB_STORE = "records";
var IDB_VERSION = 1;
var memoryCustodyMap = /* @__PURE__ */ new Map();
function createMemoryCustody() {
  return {
    async get(key) {
      const v = memoryCustodyMap.get(key);
      return v ? JSON.parse(JSON.stringify(v)) : null;
    },
    async put(key, value) {
      memoryCustodyMap.set(key, JSON.parse(JSON.stringify(value)));
    },
    async delete(key) {
      memoryCustodyMap.delete(key);
    }
  };
}
var cachedCustodyStore = null;
var DEFAULT_CUSTODY_IDB_TIMEOUT_MS = 3e3;
var NON_FATAL_CUSTODY_STORAGE_ERROR_NAMES = /* @__PURE__ */ new Set([
  "QuotaExceededError",
  "AbortError",
  "UnknownError",
  "InvalidStateError",
  "TransactionInactiveError"
]);
var NON_FATAL_CUSTODY_STORAGE_MESSAGE_RE = /QuotaExceededError|IndexedDB (?:get|put|delete|open) (?:aborted|failed|blocked|timed out)/i;
function isNonFatalCustodyStorageError(err) {
  if (err instanceof Refusal || err == null) return false;
  if (typeof err !== "object" && typeof err !== "string") return false;
  const name = typeof err === "object" && typeof err.name === "string" ? err.name : "";
  if (NON_FATAL_CUSTODY_STORAGE_ERROR_NAMES.has(name)) {
    return true;
  }
  const message = err instanceof Error ? err.message : typeof err === "object" && typeof err.message === "string" ? err.message : typeof err === "string" ? err : "";
  return NON_FATAL_CUSTODY_STORAGE_MESSAGE_RE.test(message);
}
function openRootIdentityCustody(timeoutMs = DEFAULT_CUSTODY_IDB_TIMEOUT_MS) {
  const useCache = timeoutMs === DEFAULT_CUSTODY_IDB_TIMEOUT_MS;
  if (useCache && cachedCustodyStore) return cachedCustodyStore;
  if (typeof indexedDB === "undefined") {
    const mem = createMemoryCustody();
    if (useCache) cachedCustodyStore = mem;
    return mem;
  }
  const safeTimeoutMs = Math.max(1, timeoutMs);
  const openDb = () => new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("IndexedDB open timed out"));
    }, safeTimeoutMs);
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => {
      if (settled) {
        try {
          req.result.close();
        } catch {
        }
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(req.result);
    };
    req.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(req.error ?? new Error("IndexedDB open failed"));
    };
    req.onblocked = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error("IndexedDB open blocked"));
    };
  });
  const store = {
    async get(key) {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        let settled = false;
        let resultValue = null;
        let timer = null;
        const finishResolve = () => {
          if (settled) return;
          settled = true;
          if (timer !== null) clearTimeout(timer);
          try {
            db.close();
          } catch {
          }
          resolve(resultValue);
        };
        const finishReject = (err) => {
          if (settled) return;
          settled = true;
          if (timer !== null) clearTimeout(timer);
          try {
            db.close();
          } catch {
          }
          reject(err);
        };
        const tx = db.transaction(IDB_STORE, "readonly");
        timer = setTimeout(() => {
          try {
            tx.abort();
          } catch {
          }
          finishReject(new Error("IndexedDB get timed out"));
        }, safeTimeoutMs);
        const req = tx.objectStore(IDB_STORE).get(key);
        req.onsuccess = () => {
          resultValue = req.result ?? null;
        };
        req.onerror = () => finishReject(req.error ?? new Error("IndexedDB get failed"));
        tx.onerror = () => finishReject(tx.error ?? req.error ?? new Error("IndexedDB get failed"));
        tx.onabort = () => finishReject(tx.error ?? req.error ?? new Error("IndexedDB get aborted"));
        tx.oncomplete = finishResolve;
      });
    },
    async put(key, value) {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        let settled = false;
        let timer = null;
        const finishResolve = () => {
          if (settled) return;
          settled = true;
          if (timer !== null) clearTimeout(timer);
          try {
            db.close();
          } catch {
          }
          resolve();
        };
        const finishReject = (err) => {
          if (settled) return;
          settled = true;
          if (timer !== null) clearTimeout(timer);
          try {
            db.close();
          } catch {
          }
          reject(err);
        };
        const tx = db.transaction(IDB_STORE, "readwrite");
        timer = setTimeout(() => {
          try {
            tx.abort();
          } catch {
          }
          finishReject(new Error("IndexedDB put timed out"));
        }, safeTimeoutMs);
        const req = tx.objectStore(IDB_STORE).put(value, key);
        req.onerror = () => finishReject(req.error ?? new Error("IndexedDB put failed"));
        tx.oncomplete = finishResolve;
        tx.onerror = () => finishReject(tx.error ?? req.error ?? new Error("IndexedDB put failed"));
        tx.onabort = () => finishReject(tx.error ?? req.error ?? new Error("IndexedDB put aborted"));
      });
    },
    async delete(key) {
      const db = await openDb();
      return new Promise((resolve, reject) => {
        let settled = false;
        let timer = null;
        const finishResolve = () => {
          if (settled) return;
          settled = true;
          if (timer !== null) clearTimeout(timer);
          try {
            db.close();
          } catch {
          }
          resolve();
        };
        const finishReject = (err) => {
          if (settled) return;
          settled = true;
          if (timer !== null) clearTimeout(timer);
          try {
            db.close();
          } catch {
          }
          reject(err);
        };
        const tx = db.transaction(IDB_STORE, "readwrite");
        timer = setTimeout(() => {
          try {
            tx.abort();
          } catch {
          }
          finishReject(new Error("IndexedDB delete timed out"));
        }, safeTimeoutMs);
        const req = tx.objectStore(IDB_STORE).delete(key);
        req.onerror = () => finishReject(req.error ?? new Error("IndexedDB delete failed"));
        tx.oncomplete = finishResolve;
        tx.onerror = () => finishReject(tx.error ?? req.error ?? new Error("IndexedDB delete failed"));
        tx.onabort = () => finishReject(tx.error ?? req.error ?? new Error("IndexedDB delete aborted"));
      });
    }
  };
  if (useCache) cachedCustodyStore = store;
  return store;
}
function getDefaultLegacyStorage() {
  if (typeof localStorage !== "undefined") {
    return {
      getItem: (k) => {
        try {
          return localStorage.getItem(k);
        } catch {
          return null;
        }
      },
      setItem: (k, v) => {
        try {
          localStorage.setItem(k, v);
        } catch {
        }
      },
      removeItem: (k) => {
        try {
          localStorage.removeItem(k);
        } catch {
        }
      }
    };
  }
  return {
    getItem: () => null,
    removeItem: () => {
    }
  };
}
function isEd25519IpnsKeypair(v) {
  return Boolean(v) && typeof v === "object" && typeof v.ipnsName === "string" && v.ipnsName.startsWith("k51") && Boolean(v.privateKeyJwk);
}
function ed25519JwkToIpnsKeypair(jwk) {
  if (!jwk || jwk.kty !== "OKP" || jwk.crv !== "Ed25519" || typeof jwk.x !== "string" || typeof jwk.d !== "string") {
    throw new Refusal("ERR_ROOT_IDENTITY_UNAVAILABLE", "derived Ed25519 mailbox key is invalid");
  }
  const rawPub = unb64u(jwk.x);
  const ipnsName = deriveEd25519IpnsName(rawPub);
  const publicKeyJwk = { kty: "OKP", crv: "Ed25519", x: jwk.x, ext: true };
  return {
    schema: "verdant/ipns-ed25519-key/1",
    ipnsName,
    publicKeyJwk,
    privateKeyJwk: { ...jwk }
  };
}
function parseJsonSafe(raw) {
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
function detectThreadsHeld(legacy) {
  const hist = parseJsonSafe(legacy.getItem(LEGACY.history));
  if (hist && Array.isArray(hist.localThreads)) {
    const hasNonDefaultThread = hist.localThreads.some((t) => t?.id && t.id !== "local-notes-self");
    if (hasNonDefaultThread) return true;
    const selfEvents = hist.localEvents?.["local-notes-self"];
    if (Array.isArray(selfEvents) && selfEvents.length > 1) return true;
  }
  const streamCfg = parseJsonSafe(legacy.getItem("verdant_identity_stream_config_v1"));
  if (streamCfg && typeof streamCfg.syncTopic === "string" && streamCfg.syncTopic.trim().length > 0) {
    return true;
  }
  return false;
}
async function discoverLegacyChainSigner(legacy, opts) {
  const mailbox = parseJsonSafe(legacy.getItem(LEGACY.mailbox));
  if (!mailbox) return null;
  if (typeof mailbox.lastEnvelopeJson === "string" && mailbox.lastEnvelopeJson.trim()) {
    try {
      const v = await verifyEnvelope(new TextEncoder().encode(mailbox.lastEnvelopeJson));
      if (v.signatureOk && typeof v.envelope?.senderPrismId === "string") {
        return v.envelope.senderPrismId;
      }
    } catch {
    }
  }
  const ipnsName = mailbox.keypair?.ipnsName;
  if (typeof ipnsName === "string" && ipnsName.startsWith("k51")) {
    const fetchFn = opts?.fetchImpl ?? (typeof fetch === "function" ? fetch.bind(globalThis) : null);
    if (fetchFn) {
      try {
        const base = (opts?.routingUrl || DEFAULT_BOOTSTRAP_IPNS_ROUTING_URL).replace(/\/+$/, "");
        const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
        const timer = controller ? setTimeout(() => controller.abort(), 3500) : null;
        try {
          const res = await fetchFn(ipnsHeadReadUrl(base, ipnsName), {
            headers: { Accept: "application/vnd.ipfs.ipns-record" },
            cache: "no-store",
            ...controller ? { signal: controller.signal } : {}
          });
          if (res.ok) {
            const dec = await verifyAndDecodeIpnsV2Record(ipnsName, new Uint8Array(await res.arrayBuffer()));
            if (dec.ok && dec.embeddedBytes) {
              const v = await verifyEnvelope(dec.embeddedBytes);
              if (v.signatureOk && typeof v.envelope?.senderPrismId === "string") {
                return v.envelope.senderPrismId;
              }
            }
          }
        } finally {
          if (timer) clearTimeout(timer);
        }
      } catch {
      }
    }
  }
  return null;
}
function buildInstanceIdentity(record) {
  const pub = {
    kty: "EC",
    crv: "P-256",
    x: record.privateKeyJwk.x,
    y: record.privateKeyJwk.y,
    ext: true
  };
  const isPhone = typeof navigator !== "undefined" && /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent || "");
  return {
    schema: "verdant/prism-identity/1",
    prismId: record.prismId,
    serviceInstanceId: record.serviceInstanceId || `inst-${record.prismId.replace(/^prism:/, "")}`,
    publicKeyJwk: pub,
    privateKeyJwk: record.privateKeyJwk,
    createdAt: record.createdAt || (/* @__PURE__ */ new Date()).toISOString(),
    carrier: isPhone ? "phone" : "browser"
  };
}
var cachedBootPromise = null;
var cachedBootResult = null;
async function bootBrowserRootIdentity(opts = {}) {
  const useSingleton = !opts.bypassCache && !opts.custody && !opts.legacy;
  if (useSingleton && cachedBootResult) return cachedBootResult;
  if (useSingleton && cachedBootPromise) return cachedBootPromise;
  const run = async () => {
    const custody = opts.custody ?? openRootIdentityCustody();
    const legacy = opts.legacy ?? getDefaultLegacyStorage();
    const rawStorage = opts.storage ?? (typeof navigator !== "undefined" ? navigator.storage : void 0);
    const storage = rawStorage ? {
      persist: () => new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), 2e3);
        Promise.resolve(rawStorage.persist()).then((res) => {
          clearTimeout(timer);
          resolve(Boolean(res));
        }).catch(() => {
          clearTimeout(timer);
          resolve(false);
        });
      })
    } : void 0;
    const legacyMailboxRaw = parseJsonSafe(legacy.getItem(LEGACY.mailbox));
    let chainSigner = opts.chainSigner ?? null;
    if (chainSigner === null) {
      const existingRoot = await custody.get(ROOT3).catch(() => null);
      if (!existingRoot) {
        chainSigner = await discoverLegacyChainSigner(legacy, {
          routingUrl: opts.routingUrl,
          fetchImpl: opts.fetchImpl
        });
      }
    }
    const threadsHeld = opts.threadsHeld ?? detectThreadsHeld(legacy);
    const booted = await bootIdentity({
      custody,
      legacy,
      chainSigner,
      threadsHeld,
      storage,
      slug: opts.slug ?? ""
    });
    let rootRecord = await custody.get(ROOT3);
    if (!rootRecord) {
      throw new Refusal("ERR_ROOT_IDENTITY_UNAVAILABLE", "root record disappeared after boot");
    }
    if (booted.boot === "migrated" && legacyMailboxRaw?.lastEnvelopeJson && !rootRecord.boundKeys?.ipnsLastEnvelopeJson) {
      rootRecord = {
        ...rootRecord,
        boundKeys: {
          ...rootRecord.boundKeys ?? {},
          ipnsLastEnvelopeJson: legacyMailboxRaw.lastEnvelopeJson,
          ...legacyMailboxRaw.lastEnvelopeId ? { ipnsLastEnvelopeId: legacyMailboxRaw.lastEnvelopeId } : {},
          ...legacyMailboxRaw.lastEnvelopeDigest ? { ipnsLastEnvelopeDigest: legacyMailboxRaw.lastEnvelopeDigest } : {}
        }
      };
      await custody.put(ROOT3, rootRecord);
    }
    const mailboxKeypair = isEd25519IpnsKeypair(booted.keys.ipns) ? booted.keys.ipns : ed25519JwkToIpnsKeypair(booted.keys.ipns);
    const result2 = {
      prismId: booted.prismId,
      linked: [...booted.linked],
      keys: booted.keys,
      bound: [...booted.bound],
      persisted: booted.persisted,
      boot: booted.boot,
      instanceIdentity: buildInstanceIdentity(rootRecord),
      mailboxKeypair,
      mailboxSequence: Number(rootRecord.boundKeys?.ipnsSequence ?? booted.keys.ipnsSequence ?? 0),
      mailboxLastEnvelopeJson: rootRecord.boundKeys?.ipnsLastEnvelopeJson,
      mailboxLastEnvelopeId: rootRecord.boundKeys?.ipnsLastEnvelopeId,
      mailboxLastEnvelopeDigest: rootRecord.boundKeys?.ipnsLastEnvelopeDigest
    };
    if (useSingleton) {
      cachedBootResult = result2;
    }
    return result2;
  };
  if (useSingleton) {
    cachedBootPromise = run().catch((err) => {
      cachedBootPromise = null;
      throw err;
    });
    return cachedBootPromise;
  }
  return run();
}
async function updateRootMailboxProgress(progress, custody = openRootIdentityCustody()) {
  const root = await custody.get(ROOT3);
  if (!root) {
    throw new Refusal(
      "ERR_ROOT_IDENTITY_UNAVAILABLE",
      "cannot persist mailbox progress without a root identity in custody"
    );
  }
  const currentSeq = Number(root.boundKeys?.ipnsSequence ?? 0);
  if (progress.sequence < currentSeq) {
    throw new Refusal(
      "ERR_SEQUENCE_REGRESSION",
      `IPNS sequence ${progress.sequence} is below held sequence ${currentSeq}`
    );
  }
  const unchanged = currentSeq === progress.sequence && root.boundKeys?.ipns?.ipnsName === progress.keypair.ipnsName && root.boundKeys?.ipns?.publicKeyJwk?.x === progress.keypair.publicKeyJwk?.x && (progress.lastEnvelopeId === void 0 || root.boundKeys?.ipnsLastEnvelopeId === progress.lastEnvelopeId) && (progress.lastEnvelopeDigest === void 0 || root.boundKeys?.ipnsLastEnvelopeDigest === progress.lastEnvelopeDigest) && (progress.lastEnvelopeJson === void 0 || root.boundKeys?.ipnsLastEnvelopeJson === progress.lastEnvelopeJson);
  if (!unchanged) {
    const updated = {
      ...root,
      boundKeys: {
        ...root.boundKeys ?? {},
        ipns: progress.keypair,
        ipnsSequence: progress.sequence,
        ...progress.lastEnvelopeJson !== void 0 ? { ipnsLastEnvelopeJson: progress.lastEnvelopeJson } : {},
        ...progress.lastEnvelopeId !== void 0 ? { ipnsLastEnvelopeId: progress.lastEnvelopeId } : {},
        ...progress.lastEnvelopeDigest !== void 0 ? { ipnsLastEnvelopeDigest: progress.lastEnvelopeDigest } : {}
      }
    };
    await custody.put(ROOT3, updated);
  }
  if (cachedBootResult && custody === openRootIdentityCustody()) {
    cachedBootResult = {
      ...cachedBootResult,
      mailboxKeypair: progress.keypair,
      mailboxSequence: progress.sequence,
      mailboxLastEnvelopeJson: progress.lastEnvelopeJson ?? cachedBootResult.mailboxLastEnvelopeJson,
      mailboxLastEnvelopeId: progress.lastEnvelopeId ?? cachedBootResult.mailboxLastEnvelopeId,
      mailboxLastEnvelopeDigest: progress.lastEnvelopeDigest ?? cachedBootResult.mailboxLastEnvelopeDigest
    };
  }
}

// ../afflom/verdantui/src/engine/verdantEncryptedChat.ts
var ENCRYPTED_CHAT_SCHEMA = "verdant/encrypted-chat/1";
var HPKE_SUITE_ID = "DHKEM(X25519,HKDF-SHA256)/HKDF-SHA256/ChaCha20Poly1305";
var te4 = new TextEncoder();
var td = new TextDecoder();
async function sealChatPayload(params) {
  const entries = Object.entries(params.recipientHpkeKeys).filter(
    ([id, pk]) => id.startsWith("prism:") && typeof pk === "string" && pk.length > 0
  );
  if (entries.length === 0) {
    throw new Error("refused ERR_NO_RECIPIENT_KEYS: at least one recipient HPKE public key is required");
  }
  const defaultPlaintext = params.innerPayloadForRecipient ? null : te4.encode(JSON.stringify(params.innerPayload));
  const recipients = {};
  for (const [prismId, pkB64u] of entries) {
    const pkBytes = unb64u(pkB64u);
    const recipientPlaintext = params.innerPayloadForRecipient ? te4.encode(JSON.stringify(params.innerPayloadForRecipient(prismId))) : defaultPlaintext;
    const { enc: enc2, ct } = await sealOffer(pkBytes, recipientPlaintext);
    recipients[prismId] = {
      enc: b64u(enc2),
      ct: b64u(ct)
    };
  }
  return {
    type: ENCRYPTED_CHAT_SCHEMA,
    schema: ENCRYPTED_CHAT_SCHEMA,
    suite: HPKE_SUITE_ID,
    threadId: params.threadId,
    senderPrismId: params.senderPrismId,
    at: params.at ?? (/* @__PURE__ */ new Date()).toISOString(),
    recipients
  };
}
async function openChatPayload(params) {
  if (!params.sealed || params.sealed.schema !== ENCRYPTED_CHAT_SCHEMA || !params.sealed.recipients) {
    return null;
  }
  const matchId = params.recipientPrismIds.find(
    (id) => Object.prototype.hasOwnProperty.call(params.sealed.recipients, id)
  );
  if (!matchId) return null;
  const box = params.sealed.recipients[matchId];
  if (!box?.enc || !box?.ct || !params.hpkePrivateJwk?.d) return null;
  const sk = await x25519Private(unb64u(params.hpkePrivateJwk.d));
  const pt = await openOffer(sk, unb64u(box.enc), unb64u(box.ct));
  return JSON.parse(td.decode(pt));
}

// ../afflom/verdantui/src/generated/studio/history-walk.mjs
var CHUNK = 16;
var hex2 = (b) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
var sha2562 = async (bytes) => hex2(await globalThis.crypto.subtle.digest("SHA-256", bytes));
var join = (list) => {
  const out = new Uint8Array(list.reduce((n, b) => n + b.length, 0));
  let o = 0;
  for (const b of list) {
    out.set(b, o);
    o += b.length;
  }
  return out;
};
async function verifyStep(at, fetchPart, verifyEnvelope2) {
  const parts = [];
  for (const part of at.parts) {
    const b = await fetchPart(part);
    if (!b || b.length !== part.bytes || await sha2562(b) !== part.sha256) return { code: "ERR_PREV_MISMATCH", why: "sha256" };
    parts.push(b);
  }
  const bytes = join(parts);
  if (await sha2562(bytes) !== at.sha256) return { code: "ERR_PREV_MISMATCH", why: "sha256" };
  const v = await verifyEnvelope2(bytes);
  if (v.code) return { code: v.code, why: v.why || "key order" };
  if (v.digest !== at.digest) return { code: "ERR_PREV_MISMATCH", why: "digest" };
  if (!v.signatureOk) return { code: "ERR_BAD_SIGNATURE", why: "signature" };
  return { bytes, envelope: v.envelope };
}
async function walkChunk({ mailbox, store, fetchPart, verifyEnvelope: verifyEnvelope2, chunk = CHUNK }) {
  let at = await store.cursor(mailbox.id);
  if (at === void 0) at = await mailbox.resolveHead();
  const events = [];
  while (at && events.length < chunk) {
    if (await store.has(at.digest)) {
      at = null;
      break;
    }
    const r = await verifyStep(at, fetchPart, verifyEnvelope2);
    if (r.code) {
      await store.commit(mailbox.id, events, at);
      return { state: "refused", code: r.code, why: r.why, at, kept: events.length };
    }
    events.push({ digest: at.digest, seq: at.seq, bytes: r.bytes, envelope: r.envelope });
    at = r.envelope.payload && r.envelope.payload.prev ? r.envelope.payload.prev : null;
  }
  await store.commit(mailbox.id, events, at);
  return { state: at ? "continue" : "stop", at, kept: events.length };
}

// ../afflom/verdantui/src/engine/verdantVerifiedMailboxHead.ts
var DATABASE = "verdant-verified-mailbox-heads-v1";
var STORE = "heads";
var MAX_RECORD_BYTES2 = 10 * 1024;
var HEAD_IDB_TIMEOUT_MS = 3e3;
function isNonFatalHeadStorageError(err) {
  if (isNonFatalCustodyStorageError(err)) return true;
  const msg = err instanceof Error ? err.message : typeof err === "string" ? err : "";
  return /timed out/i.test(msg);
}
var transient = /* @__PURE__ */ new Map();
function canonicalMailbox(value) {
  if (typeof value !== "string" || value.length > 128) return null;
  try {
    return deriveEd25519IpnsName(extractEd25519PubKeyFromIpnsName(value));
  } catch {
    return null;
  }
}
async function inspect(name, raw) {
  if (!(raw instanceof Uint8Array) || !raw.byteLength || raw.byteLength > MAX_RECORD_BYTES2) return null;
  try {
    const signed = await verifyAndDecodeIpnsV2Record(name, raw, { requireSignedFields: true });
    if (!signed.ok || !signed.embeddedBytes || !signed.value || signed.sequence === void 0) return null;
    const expires = Date.parse(signed.validity ?? "");
    if (!Number.isFinite(expires)) return null;
    const parsed = JSON.parse(new TextDecoder().decode(signed.embeddedBytes));
    const live = await verifyEnvelopeV2(parsed);
    let verified = live;
    if (!live.ok && live.code === "ERR_EXPIRED") {
      const issued = Date.parse(parsed?.issuedAt ?? "");
      if (!Number.isFinite(issued)) return null;
      verified = await verifyEnvelopeV2(parsed, { nowMs: issued });
    }
    if (!verified.ok || canonicalMailbox(verified.envelope.payload.ipnsMailbox) !== name) return null;
    return { raw, sequence: signed.sequence, value: signed.value, expires, live: live.ok && expires > Date.now() };
  } catch {
    return null;
  }
}
async function openStore() {
  if (typeof indexedDB === "undefined") return null;
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("IndexedDB open timed out"));
    }, HEAD_IDB_TIMEOUT_MS);
    const req = indexedDB.open(DATABASE, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE);
      }
    };
    req.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(req.error ?? new Error("IndexedDB open failed"));
    };
    req.onblocked = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error("IndexedDB open blocked"));
    };
    req.onsuccess = () => {
      const db = req.result;
      if (settled) {
        try {
          db.close();
        } catch {
        }
        return;
      }
      settled = true;
      clearTimeout(timer);
      db.onversionchange = () => db.close();
      resolve(db);
    };
  });
}
async function safeOpenStore() {
  try {
    return await openStore();
  } catch (err) {
    if (isNonFatalHeadStorageError(err)) return null;
    throw err;
  }
}
async function load(db, name) {
  const transRow = transient.get(name);
  if (!db) return { row: transRow, fromTransient: true };
  let dbRow;
  try {
    dbRow = await new Promise((resolve, reject) => {
      let settled = false;
      const tx = db.transaction(STORE, "readonly");
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          tx.abort();
        } catch {
        }
        reject(new Error("IndexedDB load timed out"));
      }, HEAD_IDB_TIMEOUT_MS);
      const read = tx.objectStore(STORE).get(name);
      tx.oncomplete = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(read.result);
      };
      tx.onerror = tx.onabort = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(tx.error ?? read.error ?? new Error("IndexedDB load aborted"));
      };
    });
  } catch (err) {
    if (isNonFatalHeadStorageError(err)) return { row: transRow, fromTransient: true };
    throw err;
  }
  if (!transRow) return { row: dbRow, fromTransient: false };
  if (!dbRow) return { row: transRow, fromTransient: true };
  const [dbHead, transHead] = await Promise.all([inspect(name, dbRow.raw), inspect(name, transRow.raw)]);
  if (!dbHead) return { row: transRow, fromTransient: true };
  if (!transHead) return { row: dbRow, fromTransient: false };
  if (transHead.sequence > dbHead.sequence) return { row: transRow, fromTransient: true };
  if (transHead.sequence === dbHead.sequence && transRow.witness && !dbRow.witness) {
    return { row: transRow, fromTransient: true };
  }
  return { row: dbRow, fromTransient: false };
}
function replace(db, name, previous, next) {
  if (!db) {
    if (transient.get(name)?.generation !== previous?.generation) return Promise.resolve(false);
    transient.set(name, next);
    return Promise.resolve(true);
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    const tx = db.transaction(STORE, "readwrite");
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        tx.abort();
      } catch {
      }
      reject(new Error("IndexedDB replace timed out"));
    }, HEAD_IDB_TIMEOUT_MS);
    const store = tx.objectStore(STORE);
    const read = store.get(name);
    let replaced = false;
    read.onsuccess = () => {
      if (read.result?.generation !== previous?.generation) return;
      store.put(next, name);
      replaced = true;
    };
    tx.oncomplete = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(replaced);
    };
    tx.onerror = tx.onabort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(tx.error ?? read.error ?? new Error("IndexedDB replace aborted"));
    };
  });
}
async function heldProof(name, row) {
  if (!row) return null;
  const head = await inspect(name, row.raw);
  if (!head || typeof row.generation !== "string") throw new Error("Stored mailbox head failed verification");
  if (!row.witness) return { head, conflict: false };
  const witness = await inspect(name, row.witness);
  if (!witness || witness.sequence !== head.sequence || witness.value === head.value)
    throw new Error("Stored mailbox conflict proof failed verification");
  return { head, conflict: true };
}
function result(head, conflict) {
  return { bytes: head?.live && head.expires > Date.now() && !conflict ? head.raw.slice() : null, conflict };
}
async function readVerifiedMailboxHead(mailbox) {
  const name = canonicalMailbox(mailbox);
  if (!name) return null;
  const db = await safeOpenStore();
  try {
    const { row } = await load(db, name);
    const held = await heldProof(name, row);
    return held ? result(held.head, held.conflict).bytes : null;
  } finally {
    db?.close();
  }
}
async function commitVerifiedMailboxHead(mailbox, bytes) {
  const name = canonicalMailbox(mailbox);
  if (!name) return result(null, false);
  const incoming = bytes.byteLength <= MAX_RECORD_BYTES2 ? await inspect(name, bytes.slice()) : null;
  if (!incoming?.live) return result(null, false);
  const db = await safeOpenStore();
  try {
    for (; ; ) {
      const { row, fromTransient } = await load(db, name);
      const held = await heldProof(name, row);
      let next = { generation: crypto.randomUUID(), raw: incoming.raw };
      let conflict = false;
      if (held && row) {
        const old = held.head;
        if (incoming.sequence < old.sequence) return result(old, held.conflict);
        if (incoming.sequence === old.sequence) {
          if (held.conflict) return result(null, true);
          if (old.value !== incoming.value) {
            next = { ...next, raw: old.raw, witness: incoming.raw };
            conflict = true;
          } else if (incoming.expires <= old.expires) return result(old, false);
        }
      }
      if (fromTransient) {
        if (transient.get(name)?.generation !== row?.generation) continue;
        transient.set(name, next);
        return result(incoming, conflict);
      }
      try {
        if (await replace(db, name, row, next)) {
          return result(incoming, conflict);
        }
      } catch (err) {
        if (isNonFatalHeadStorageError(err)) {
          transient.set(name, next);
          return result(incoming, conflict);
        }
        throw err;
      }
    }
  } finally {
    db?.close();
  }
}

// ../afflom/verdantui/src/engine/verdantIpnsMailbox.ts
var DEFAULT_IPNS_ROUTING_URL = DEFAULT_BOOTSTRAP_IPNS_ROUTING_URL;
var RELEASE_STEWARD_KEYS = Object.freeze([
  {
    role: "verdantui-release-steward",
    publicKeyXY: ["uBtD5UjZQyIbiVXBH0_qRVCDGnXhv6efSEo7okP67_I", "yuIYL0qt0WCuwx7hO7zzKva2WUM-thtxaj8Lmm0WWV4"]
  }
]);
var CHUNK_BYTES = 4800;
var te5 = new TextEncoder();
var td2 = new TextDecoder();
async function sha256HexBytes(bytes) {
  const subtle2 = globalThis.crypto?.subtle;
  if (!subtle2) throw new Error("refused: WebCrypto SubtleCrypto unavailable");
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const digest = new Uint8Array(await subtle2.digest("SHA-256", buf));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}
async function prepareV2OnlyPartsSigned(bytes, role = "part") {
  const parts = [];
  const signedRecords = [];
  for (let off = 0; off < bytes.byteLength; off += CHUNK_BYTES) {
    const slice = bytes.subarray(off, Math.min(bytes.byteLength, off + CHUNK_BYTES));
    const kp = await createEd25519IpnsKeypair();
    const cid = encodeIdentityCidV1(slice);
    const rec = await createSignedIpnsV2Record({
      privateKeyJwk: kp.privateKeyJwk,
      value: `/ipfs/${cid}`,
      sequence: 1,
      ttlMs: 3e5,
      validityMs: 48 * 36e5,
      v2Only: true
    });
    const partRef = {
      ipns: kp.ipnsName,
      bytes: slice.byteLength,
      sha256: await sha256HexBytes(slice)
    };
    parts.push(partRef);
    signedRecords.push({
      ipnsName: kp.ipnsName,
      recordBytes: rec,
      role,
      partRef
    });
  }
  return { sha256: await sha256HexBytes(bytes), parts, signedRecords };
}
var MAX_INLINE_ENVELOPE_BYTES = 3e3;
async function fetchPartRecord(route, ipnsName, fetchImpl, via = IPNS_READ_VIA_BROWSER, nowMs = Date.now()) {
  const routingBase = (typeof route === "string" ? route : route.url).replace(/\/+$/, "");
  if (isGatewayRateLimited(routingBase, nowMs)) {
    return null;
  }
  const plain = typeof route !== "string" && route.kind === "trustless-gateway" ? `${routingBase}/ipns/${encodeURIComponent(ipnsName)}?format=ipns-record` : ipnsRecordReadUrl(routingBase, ipnsName, via);
  for (const url of [plain, `${plain}&r=${nowMs.toString(36)}`]) {
    try {
      const res = await fetchImpl(url, {
        headers: { Accept: "application/vnd.ipfs.ipns-record" },
        cache: "no-store"
      });
      if (res.status === 429) {
        markGatewayRateLimited(routingBase, res.headers?.get?.("Retry-After") ?? null, nowMs);
        return null;
      }
      if (!res.ok) continue;
      clearGatewayCooldown(routingBase);
      const dec = await verifyAndDecodeIpnsV2Record(ipnsName, new Uint8Array(await res.arrayBuffer()));
      if (dec.ok && dec.embeddedBytes) return dec.embeddedBytes;
    } catch {
    }
  }
  return null;
}
async function readVerifiedParts(routingUrl, ref, fetchImpl, via = IPNS_READ_VIA_BROWSER) {
  const routes = typeof routingUrl === "string" ? [routingUrl] : routingUrl;
  const chunks = [];
  for (const part of ref.parts) {
    let verified = null;
    for (const route of routes) {
      const bytes = await fetchPartRecord(route, part.ipns, fetchImpl, via);
      if (bytes && bytes.byteLength === part.bytes && await sha256HexBytes(bytes) === part.sha256) {
        verified = bytes;
        break;
      }
    }
    if (!verified) return null;
    chunks.push(verified);
  }
  const whole = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let off = 0;
  for (const c of chunks) {
    whole.set(c, off);
    off += c.byteLength;
  }
  return await sha256HexBytes(whole) === ref.sha256 ? whole : null;
}
async function resolveRelayPayload(envelope, routingUrl, fetchImpl, via = IPNS_READ_VIA_BROWSER) {
  const p = envelope.payload;
  if (p?.relayPayload !== void 0) return p.relayPayload;
  const ref = p?.relayPayloadRef;
  if (!ref || typeof ref.sha256 !== "string" || !Array.isArray(ref.parts) || ref.parts.length === 0) {
    return void 0;
  }
  const bytes = await readVerifiedParts(routingUrl, ref, fetchImpl, via);
  if (!bytes) return void 0;
  try {
    return JSON.parse(td2.decode(bytes));
  } catch {
    return void 0;
  }
}
var MAX_UNRESOLVED_RELAY = 4096;
function encodeBytesBase64(bytes) {
  if (typeof Buffer !== "undefined") {
    return Buffer.from(bytes).toString("base64");
  }
  let bin = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}
function decodeBytesBase64(b64) {
  if (typeof Buffer !== "undefined") {
    return new Uint8Array(Buffer.from(b64, "base64"));
  }
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}
var MemoryMailboxReservationStore = class {
  constructor(persistPrefix) {
    this.persistPrefix = persistPrefix;
    this.locks = /* @__PURE__ */ new Map();
    this.reservations = /* @__PURE__ */ new Map();
    this.checkpoints = /* @__PURE__ */ new Map();
    this.highestFences = /* @__PURE__ */ new Map();
    this.activeTurns = /* @__PURE__ */ new Map();
  }
  storageGet(key) {
    if (!this.persistPrefix || typeof window === "undefined" || !window.localStorage) return null;
    try {
      return window.localStorage.getItem(`${this.persistPrefix}:${key}`);
    } catch {
      return null;
    }
  }
  storageSet(key, val) {
    if (!this.persistPrefix || typeof window === "undefined" || !window.localStorage) return;
    try {
      window.localStorage.setItem(`${this.persistPrefix}:${key}`, val);
    } catch {
    }
  }
  storageRemove(key) {
    if (!this.persistPrefix || typeof window === "undefined" || !window.localStorage) return;
    try {
      window.localStorage.removeItem(`${this.persistPrefix}:${key}`);
    } catch {
    }
  }
  nextFenceToken(mailboxId) {
    const rawStored = this.storageGet(`fence:${mailboxId}`);
    const storedFence = rawStored ? Number(rawStored) || 0 : 0;
    const prev = Math.max(this.highestFences.get(mailboxId) ?? 0, storedFence);
    const next = prev + 1;
    this.highestFences.set(mailboxId, next);
    this.storageSet(`fence:${mailboxId}`, String(next));
    return next;
  }
  async runLocked(mailboxId, fn) {
    const prev = this.locks.get(mailboxId) ?? Promise.resolve();
    const runViaLock = async () => fn();
    const run = prev.then(() => {
      const navLocks = globalThis.navigator?.locks;
      if (this.persistPrefix && navLocks && typeof navLocks.request === "function") {
        return navLocks.request(`${this.persistPrefix}:lock:${mailboxId}`, runViaLock);
      }
      return runViaLock();
    });
    const tail = run.then(
      () => void 0,
      () => void 0
    );
    this.locks.set(mailboxId, tail);
    try {
      return await run;
    } finally {
      if (this.locks.get(mailboxId) === tail) {
        this.locks.delete(mailboxId);
      }
    }
  }
  async loadReservation(mailboxId) {
    const mem = this.reservations.get(mailboxId);
    if (mem) return mem;
    const raw = this.storageGet(`res:${mailboxId}`);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.schema === "verdant/mailbox-head-reservation/1") {
        this.reservations.set(mailboxId, parsed);
        return parsed;
      }
    } catch {
    }
    return null;
  }
  async saveReservation(reservation, opts) {
    const existing = await this.loadReservation(reservation.mailboxId);
    if (opts?.expectedFenceToken !== void 0 && existing && existing.fenceToken !== opts.expectedFenceToken) {
      throw new Error(
        `refused ERR_STALE_FENCE_TOKEN: expected fence ${opts.expectedFenceToken}, active fence ${existing.fenceToken}`
      );
    }
    const maxKnownFence = Math.max(
      this.highestFences.get(reservation.mailboxId) ?? 0,
      Number(this.storageGet(`fence:${reservation.mailboxId}`) ?? "0") || 0
    );
    if (opts?.expectedFenceToken !== void 0 && opts.expectedFenceToken < maxKnownFence) {
      throw new Error(
        `refused ERR_STALE_FENCE_TOKEN: fence ${opts.expectedFenceToken} superseded by ${maxKnownFence}`
      );
    }
    this.highestFences.set(reservation.mailboxId, Math.max(maxKnownFence, reservation.fenceToken));
    this.storageSet(`fence:${reservation.mailboxId}`, String(Math.max(maxKnownFence, reservation.fenceToken)));
    const next = { ...reservation, updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
    this.reservations.set(reservation.mailboxId, next);
    this.storageSet(`res:${reservation.mailboxId}`, JSON.stringify(next));
    return next;
  }
  async acquireReservation(params) {
    return this.runLocked(params.mailboxId, async () => {
      const existing = await this.loadReservation(params.mailboxId);
      if (existing) {
        if (existing.eventId !== params.eventId) {
          return { status: "other-reserved", reservation: existing };
        }
        return { status: "resumed", reservation: existing };
      }
      const checkpoint = await this.loadCheckpoint(params.mailboxId);
      const fenceToken = this.nextFenceToken(params.mailboxId);
      const created = {
        schema: "verdant/mailbox-head-reservation/1",
        mailboxId: params.mailboxId,
        reservationId: `rsv-${fenceToken}-${params.eventId.slice(0, 16)}`,
        fenceToken,
        writerId: params.writerId,
        eventId: params.eventId,
        ...params.threadId ? { threadId: params.threadId } : {},
        ...params.originalAudience ? { originalAudience: [...params.originalAudience] } : {},
        ...params.destinationKeyId ? { destinationKeyId: params.destinationKeyId } : {},
        verifiedParentSeq: checkpoint?.sequence ?? 0,
        ...checkpoint?.envelopeId ? { verifiedParentEnvelopeId: checkpoint.envelopeId } : {},
        ...checkpoint?.digest ? { verifiedParentEnvelopeDigest: checkpoint.digest } : {},
        ...checkpoint?.envelopeJson ? { verifiedParentEnvelopeJson: checkpoint.envelopeJson } : {},
        nextSequence: (checkpoint?.sequence ?? 0) + 1,
        state: "reserved",
        outcomeUnknown: false,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      await this.saveReservation(created);
      return { status: "acquired", reservation: created };
    });
  }
  async fenceReservation(params) {
    return this.runLocked(params.mailboxId, async () => {
      const existing = await this.loadReservation(params.mailboxId);
      if (!existing) {
        throw new Error(`refused ERR_RESERVATION_MISSING: no active reservation for ${params.mailboxId}`);
      }
      if (existing.eventId !== params.eventId) {
        throw new Error(`refused ERR_OTHER_EVENT_RESERVED: mailbox reserved by ${existing.eventId}`);
      }
      if (existing.fenceToken !== params.expectedFenceToken) {
        throw new Error(
          `refused ERR_STALE_FENCE_TOKEN: expected fence ${params.expectedFenceToken}, active fence ${existing.fenceToken}`
        );
      }
      const nextFence = this.nextFenceToken(params.mailboxId);
      const fenced = {
        ...existing,
        fenceToken: nextFence,
        writerId: params.writerId,
        candidateRecordBase64: void 0,
        signedDependencies: void 0,
        prev: void 0,
        envelopeId: void 0,
        envelopeDigest: void 0,
        envelopeJson: void 0,
        outcomeUnknown: false,
        state: "reserved",
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      return this.saveReservation(fenced);
    });
  }
  async commitCheckpointAndRelease(params) {
    return this.runLocked(params.mailboxId, async () => {
      const existing = await this.loadReservation(params.mailboxId);
      if (!existing || existing.reservationId !== params.reservationId) {
        throw new Error(`refused ERR_RESERVATION_MISMATCH: cannot commit released or foreign reservation`);
      }
      if (existing.fenceToken !== params.fenceToken) {
        throw new Error(
          `refused ERR_STALE_FENCE_TOKEN: expected fence ${params.fenceToken}, active fence ${existing.fenceToken}`
        );
      }
      const prevCp = await this.loadCheckpoint(params.mailboxId);
      const nextCp = {
        schema: "verdant/mailbox-checkpoint/1",
        mailboxId: params.mailboxId,
        sequence: Math.max(prevCp?.sequence ?? 0, params.sequence),
        fenceToken: params.fenceToken,
        envelopeId: params.envelopeId,
        digest: params.digest,
        envelopeJson: params.envelopeJson,
        updatedAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      await this.saveCheckpoint(nextCp);
      this.reservations.delete(params.mailboxId);
      this.storageRemove(`res:${params.mailboxId}`);
      return nextCp;
    });
  }
  async releaseReservation(mailboxId, reservationId, fenceToken) {
    return this.runLocked(mailboxId, async () => {
      const existing = await this.loadReservation(mailboxId);
      if (!existing || existing.reservationId !== reservationId || existing.fenceToken !== fenceToken || existing.state !== "reserved" || existing.candidateRecordBase64 || existing.outcomeUnknown) {
        return;
      }
      this.reservations.delete(mailboxId);
      this.storageRemove(`res:${mailboxId}`);
    });
  }
  async loadCheckpoint(mailboxId) {
    const mem = this.checkpoints.get(mailboxId);
    if (mem) return mem;
    const raw = this.storageGet(`cp:${mailboxId}`);
    if (!raw) return null;
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.schema === "verdant/mailbox-checkpoint/1") {
        this.checkpoints.set(mailboxId, parsed);
        return parsed;
      }
    } catch {
    }
    return null;
  }
  async saveCheckpoint(checkpoint) {
    const prev = await this.loadCheckpoint(checkpoint.mailboxId);
    if (prev && prev.sequence > checkpoint.sequence) return;
    this.checkpoints.set(checkpoint.mailboxId, checkpoint);
    this.storageSet(`cp:${checkpoint.mailboxId}`, JSON.stringify(checkpoint));
  }
  async waitForActiveTurn(mailboxId) {
    const active = this.activeTurns.get(mailboxId);
    if (!active) return false;
    await active.promise;
    return true;
  }
  beginActiveTurn(mailboxId) {
    let resolveFn = () => {
    };
    const promise = new Promise((res) => {
      resolveFn = res;
    });
    const entry = { promise, resolve: resolveFn };
    this.activeTurns.set(mailboxId, entry);
    return () => {
      if (this.activeTurns.get(mailboxId) === entry) {
        this.activeTurns.delete(mailboxId);
      }
      resolveFn();
    };
  }
};
var DEFAULT_BROWSER_MAILBOX_RESERVATION_STORE = new MemoryMailboxReservationStore("verdant:mbx:v1");
function getDefaultBrowserMailboxReservationStore() {
  return DEFAULT_BROWSER_MAILBOX_RESERVATION_STORE;
}
var VerdantIpnsMailboxClient = class {
  constructor(opts) {
    this.readGateways = null;
    this.explicitWriteRoutes = null;
    this.state = null;
    this.seenDigestsByPeer = /* @__PURE__ */ new Map();
    this.lastSeqByPeer = /* @__PURE__ */ new Map();
    /** Where an unfinished `prev` walk stopped, per peer mailbox, so the next poll resumes it. */
    this.resumePrevByPeer = /* @__PURE__ */ new Map();
    this.cachedHeadBytesByPeer = /* @__PURE__ */ new Map();
    /** Verified envelopes whose referenced payload parts could not be read yet, by digest. */
    this.unresolvedRelay = /* @__PURE__ */ new Map();
    this.publishQueue = Promise.resolve();
    this.via = opts?.via ?? IPNS_READ_VIA_BROWSER;
    const initialRoutes = opts?.writeRoutes ?? opts?.routingUrls;
    const normalizedInitial = initialRoutes && initialRoutes.length > 0 ? initialRoutes.map(
      (r) => typeof r === "string" ? {
        id: `writer-${normalizeTransportRouteUrl(r)}`,
        url: normalizeTransportRouteUrl(r),
        kind: "delegated-routing",
        operations: ["ipns:read", "ipns:write"],
        failureDomain: (() => {
          try {
            return `host:${new URL(r).hostname.toLowerCase()}`;
          } catch {
            return normalizeTransportRouteUrl(r);
          }
        })(),
        throttleScope: (() => {
          try {
            return `scope:${new URL(r).origin.toLowerCase()}`;
          } catch {
            return `scope:${normalizeTransportRouteUrl(r).toLowerCase()}`;
          }
        })(),
        evidencedWrite: true,
        authorized: true,
        policyAllowed: true
      } : { ...r, url: normalizeTransportRouteUrl(r.url) }
    ) : null;
    this.explicitWriteRoutes = normalizedInitial;
    const firstWriteUrl = normalizedInitial?.[0]?.url;
    this._routingUrl = (opts?.routingUrl || firstWriteUrl || DEFAULT_IPNS_ROUTING_URL).replace(/\/+$/, "");
    this.fetchImpl = opts?.fetchImpl ?? globalThis.fetch.bind(globalThis);
    this.usesInjectedState = Boolean(opts?.initialState);
    this.nowMsFn = opts?.nowMsFn ?? (() => Date.now());
    this.randomFn = opts?.randomFn;
    this.sleepImpl = opts?.sleepImpl;
    this.putMaxAttempts = opts?.putMaxAttempts;
    this.reservationStore = opts?.reservationStore ?? getDefaultBrowserMailboxReservationStore();
    this.writerId = opts?.writerId ?? `browser-${Math.random().toString(16).slice(2, 10)}`;
    if (opts?.readGateways && opts.readGateways.length > 0) {
      this.readGateways = [...opts.readGateways];
    }
    if (opts?.initialState) {
      this.state = opts.initialState;
    }
  }
  get routingUrl() {
    return this._routingUrl;
  }
  /** See `resolveRelayPayload`: inline payload, or the kappa-addressed parts it names across eligible read gateways. */
  async resolveRelayPayload(envelope) {
    const p = envelope.payload;
    if (p && "relayPayload" in p && p.relayPayload !== void 0) return p.relayPayload;
    const candidates = Array.from(
      /* @__PURE__ */ new Set([
        ...(this.readGateways ?? []).map((g2) => g2.url.replace(/\/+$/, "")),
        this.routingUrl.replace(/\/+$/, "")
      ])
    ).filter(Boolean);
    for (const gw of candidates) {
      const resolved = await resolveRelayPayload(envelope, gw, this.fetchImpl, this.via);
      if (resolved !== void 0) return resolved;
    }
    return void 0;
  }
  /**
   * Resolves a polled envelope's payload. An envelope whose referenced parts cannot be read yet is kept, so
   * the poll cursor moving past it never loses it: `retryUnresolvedRelayPayloads` returns it once its parts
   * read, exactly once.
   */
  async resolveRelayPayloadOrKeep(envelope) {
    this.unresolvedRelay.delete(envelope.digest);
    const resolved = await this.resolveRelayPayload(envelope);
    const p = envelope.payload;
    if (resolved === void 0 && p?.relayPayloadRef) {
      if (this.unresolvedRelay.size >= MAX_UNRESOLVED_RELAY) {
        const oldest = this.unresolvedRelay.keys().next().value;
        if (oldest !== void 0) this.unresolvedRelay.delete(oldest);
      }
      this.unresolvedRelay.set(envelope.digest, envelope);
    }
    return resolved;
  }
  /** Envelopes whose payload parts could not be read yet, oldest first. */
  unresolvedRelayEnvelopes() {
    return [...this.unresolvedRelay.values()];
  }
  /** Retries every kept envelope; returns those that now resolve (each once) and keeps the rest. */
  async retryUnresolvedRelayPayloads(alreadyArchived) {
    const out = [];
    for (const [digest, envelope] of [...this.unresolvedRelay]) {
      if (alreadyArchived && await alreadyArchived(envelope)) {
        this.unresolvedRelay.delete(digest);
        continue;
      }
      const relayPayload = await this.resolveRelayPayload(envelope);
      if (relayPayload !== void 0) {
        this.unresolvedRelay.delete(digest);
        out.push({ envelope, relayPayload });
      }
    }
    return out;
  }
  setRoutingUrl(routingUrl) {
    this._routingUrl = (routingUrl || DEFAULT_IPNS_ROUTING_URL).replace(/\/+$/, "");
  }
  setWriteRoutes(routes) {
    if (!routes || routes.length === 0) {
      this.explicitWriteRoutes = null;
      return;
    }
    this.explicitWriteRoutes = routes.map(
      (r, idx) => typeof r === "string" ? {
        id: `writer-${idx}-${normalizeTransportRouteUrl(r)}`,
        url: normalizeTransportRouteUrl(r),
        kind: "delegated-routing",
        operations: ["ipns:read", "ipns:write"],
        failureDomain: (() => {
          try {
            return `host:${new URL(r).hostname.toLowerCase()}`;
          } catch {
            return normalizeTransportRouteUrl(r);
          }
        })(),
        throttleScope: (() => {
          try {
            return `scope:${new URL(r).origin.toLowerCase()}`;
          } catch {
            return `scope:${normalizeTransportRouteUrl(r).toLowerCase()}`;
          }
        })(),
        evidencedWrite: true,
        authorized: true,
        policyAllowed: true
      } : { ...r, url: normalizeTransportRouteUrl(r.url) }
    );
    if (this.explicitWriteRoutes[0]?.url) {
      this._routingUrl = this.explicitWriteRoutes[0].url;
    }
  }
  getWriteRoutes() {
    if (this.explicitWriteRoutes && this.explicitWriteRoutes.length > 0) {
      return this.explicitWriteRoutes;
    }
    if (this._routingUrl && this._routingUrl !== DEFAULT_IPNS_ROUTING_URL) {
      return [
        {
          id: `writer-${this._routingUrl}`,
          url: this._routingUrl,
          kind: "delegated-routing",
          operations: ["ipns:read", "ipns:write"],
          failureDomain: (() => {
            try {
              return `host:${new URL(this._routingUrl).hostname.toLowerCase()}`;
            } catch {
              return this._routingUrl;
            }
          })(),
          throttleScope: (() => {
            try {
              return `scope:${new URL(this._routingUrl).origin.toLowerCase()}`;
            } catch {
              return `scope:${this._routingUrl.toLowerCase()}`;
            }
          })(),
          evidencedWrite: true,
          authorized: true,
          policyAllowed: true
        }
      ];
    }
    return resolveBootstrapIpnsWriteRoutes([this._routingUrl]);
  }
  setReadGateways(gateways) {
    this.readGateways = gateways.length > 0 ? [...gateways] : null;
  }
  setReservationStore(store) {
    this.reservationStore = store;
  }
  getReservationStore() {
    return this.reservationStore;
  }
  async ensureMailboxState() {
    if (this.state) return this.state;
    const booted = await bootBrowserRootIdentity({
      routingUrl: this.routingUrl,
      fetchImpl: this.fetchImpl
    });
    this.state = {
      schema: "verdant/ipns-mailbox-state/1",
      keypair: booted.mailboxKeypair,
      sequence: booted.mailboxSequence,
      ...booted.mailboxLastEnvelopeJson ? { lastEnvelopeJson: booted.mailboxLastEnvelopeJson } : {},
      ...booted.mailboxLastEnvelopeId ? { lastEnvelopeId: booted.mailboxLastEnvelopeId } : {},
      ...booted.mailboxLastEnvelopeDigest ? { lastEnvelopeDigest: booted.mailboxLastEnvelopeDigest } : {}
    };
    return this.state;
  }
  async persistState() {
    if (!this.state || this.usesInjectedState) return;
    try {
      await updateRootMailboxProgress({
        keypair: this.state.keypair,
        sequence: this.state.sequence,
        lastEnvelopeJson: this.state.lastEnvelopeJson,
        lastEnvelopeId: this.state.lastEnvelopeId,
        lastEnvelopeDigest: this.state.lastEnvelopeDigest
      });
    } catch (err) {
      if (isNonFatalCustodyStorageError(err)) {
        console.warn("[verdant-mailbox] custody progress mirror write skipped after non-fatal storage error:", err);
        return;
      }
      throw err;
    }
  }
  getLocalIpnsName() {
    return this.state?.keypair.ipnsName ?? null;
  }
  /**
   * Publishes a signed `verdant/envelope/2` to this host's live public-IPFS IPNS V2 mailbox,
   * automatically archiving the previous head envelope into a V2-only IPNS `prev` locator so
   * offline readers can walk back and recover every missed message, and failing over across
   * eligible independent IPNS writers with bit-identical signed dependency bytes (`NS-2`/`NS-6`).
   */
  publishEnvelope(identity, params) {
    const run = this.publishQueue.then(() => this.publishEnvelopeSerialized(identity, params));
    this.publishQueue = run.then(
      () => void 0,
      () => void 0
    );
    return run;
  }
  /** Prepares a signed IPNS head + dependency records ONCE so retries & failovers reuse identical bytes. */
  async prepareEnvelopeBundle(identity, params) {
    let st = await this.ensureMailboxState();
    const cp = await this.reservationStore.loadCheckpoint(st.keypair.ipnsName);
    if (cp && cp.sequence > st.sequence) {
      st = {
        ...st,
        sequence: cp.sequence,
        lastEnvelopeJson: cp.envelopeJson,
        lastEnvelopeId: cp.envelopeId,
        lastEnvelopeDigest: cp.digest
      };
      this.state = st;
    }
    const signedDependencies = [];
    let prev;
    if (!params.unlinkPrev && st.sequence > 0 && st.lastEnvelopeJson && st.lastEnvelopeId && st.lastEnvelopeDigest) {
      const archived = await prepareV2OnlyPartsSigned(te5.encode(st.lastEnvelopeJson), "prev");
      signedDependencies.push(...archived.signedRecords);
      prev = {
        seq: st.sequence,
        id: st.lastEnvelopeId,
        digest: st.lastEnvelopeDigest,
        sha256: archived.sha256,
        parts: archived.parts
      };
    }
    const nextSeq = st.sequence + 1;
    const sign = (payload) => createSignedEnvelopeV2(identity, {
      deliveryClass: "persistent",
      payloadKind: params.payloadKind ?? "thread-event",
      destinationKeyId: params.destinationKeyId,
      ...params.inReplyTo ? { inReplyTo: params.inReplyTo } : {},
      payload: {
        ...payload,
        ipnsMailbox: st.keypair.ipnsName,
        ...prev ? { prev } : {}
      }
    });
    let envelope = await sign(params.payload);
    let envJson = JSON.stringify(envelope);
    const { relayPayload, ...rest } = params.payload;
    if ((te5.encode(envJson).byteLength > MAX_INLINE_ENVELOPE_BYTES || keyOrderConflict(envelope) !== null) && relayPayload !== void 0) {
      const payloadBytes = te5.encode(JSON.stringify(relayPayload));
      const stored = await prepareV2OnlyPartsSigned(payloadBytes, "part");
      signedDependencies.push(...stored.signedRecords);
      envelope = await sign({
        ...rest,
        relayPayloadRef: { sha256: stored.sha256, bytes: payloadBytes.byteLength, parts: stored.parts }
      });
      envJson = JSON.stringify(envelope);
    }
    const envBytes = te5.encode(envJson);
    const valueCid = encodeIdentityCidV1(envBytes);
    const recordBytes = await createSignedIpnsV2Record({
      privateKeyJwk: st.keypair.privateKeyJwk,
      value: `/ipfs/${valueCid}`,
      sequence: nextSeq,
      ttlMs: 6e4,
      validityMs: 48 * 36e5,
      v2Only: true
    });
    return {
      idempotencyKey: params.idempotencyKey ?? envelope.digest,
      ipnsName: st.keypair.ipnsName,
      seq: nextSeq,
      envelope,
      envJson,
      recordBytes,
      signedDependencies,
      ...prev ? { prev } : {}
    };
  }
  /** Reconciles an ambiguous head outcome against signed mailbox head & reachable prev history (`NS-6`/`NS-9`). */
  async reconcileHead(params) {
    const st = await this.ensureMailboxState();
    const gateways = this.readGateways && this.readGateways.length > 0 ? [...this.readGateways] : this.getWriteRoutes().filter((r) => r.operations.includes("ipns:read")).map((r) => ({
      url: r.url,
      kind: r.kind === "trustless-gateway" ? "trustless-gateway" : "delegated-routing"
    }));
    if (gateways.length === 0) {
      gateways.push({ url: this.routingUrl, kind: "delegated-routing" });
    }
    const race = await raceGatewaysForNewestIpnsRecord(st.keypair.ipnsName, gateways, {
      fetchImpl: this.fetchImpl
    });
    const hasGatewayCoverageGap = race.refusedGateways.some((r) => !/^HTTP 404$/i.test(r.reason.trim()));
    if (!race.winner || !race.winner.record.embeddedBytes || race.conflictAtHighestSequence) {
      const anyNotFound = !race.conflictAtHighestSequence && race.refusedGateways.some((r) => /\bHTTP 404\b/.test(r.reason));
      const allNotFound = !race.conflictAtHighestSequence && gateways.length > 0 && race.refusedGateways.length === gateways.length && race.refusedGateways.every((r) => /^HTTP 404$/i.test(r.reason.trim()));
      return {
        status: anyNotFound ? "absent" : "indeterminate",
        headSeq: st.sequence,
        completeHistoryVerified: allNotFound,
        reservedRecordSuperseded: false,
        hasGatewayCoverageGap,
        conflictAtHighestSequence: race.conflictAtHighestSequence
      };
    }
    let headEnv;
    try {
      headEnv = JSON.parse(td2.decode(race.winner.record.embeddedBytes));
      const v = await verifyEnvelopeV2(headEnv);
      if (!v.ok) {
        return {
          status: "indeterminate",
          headSeq: race.winner.sequence,
          completeHistoryVerified: false,
          reservedRecordSuperseded: false,
          hasGatewayCoverageGap,
          conflictAtHighestSequence: false
        };
      }
    } catch {
      return {
        status: "indeterminate",
        headSeq: race.winner.sequence,
        completeHistoryVerified: false,
        reservedRecordSuperseded: false,
        hasGatewayCoverageGap,
        conflictAtHighestSequence: false
      };
    }
    const headSeq = race.winner.sequence;
    const headEnvJson = JSON.stringify(headEnv);
    if (headEnv.id === params.envelopeId || headEnv.digest === params.envelopeDigest) {
      const changed = headSeq > st.sequence || st.lastEnvelopeId !== headEnv.id || st.lastEnvelopeDigest !== headEnv.digest || st.lastEnvelopeJson !== headEnvJson;
      if (changed) {
        this.state = {
          ...st,
          sequence: Math.max(st.sequence, headSeq),
          lastEnvelopeJson: headEnvJson,
          lastEnvelopeId: headEnv.id,
          lastEnvelopeDigest: headEnv.digest
        };
        await this.persistState();
      }
      return {
        status: "committed",
        headSeq,
        headEnvelopeId: headEnv.id,
        headEnvelopeDigest: headEnv.digest,
        headEnvelopeJson: headEnvJson,
        matchedAtSeq: headSeq,
        completeHistoryVerified: !hasGatewayCoverageGap,
        reservedRecordSuperseded: false,
        hasGatewayCoverageGap,
        conflictAtHighestSequence: false
      };
    }
    let cursorPrev = headEnv.payload?.prev;
    const hops = Math.max(1, params.maxPrevHops ?? 16);
    const routesByUrl = new Map(gateways.map((g2) => [g2.url.replace(/\/+$/, ""), g2]));
    const confirmedRoutes = race.winner.confirmingGateways.flatMap((url) => {
      const route = routesByUrl.get(url);
      return route ? [route] : [];
    });
    let earliestVerifiedSeq = headSeq;
    let reachedPrevExhaustion = !cursorPrev;
    for (let i = 0; i < hops && cursorPrev; i++) {
      const prevBytes = await readVerifiedParts(
        confirmedRoutes,
        cursorPrev,
        this.fetchImpl,
        this.via
      );
      if (!prevBytes) {
        return {
          status: "indeterminate",
          headSeq,
          headEnvelopeId: headEnv.id,
          headEnvelopeDigest: headEnv.digest,
          headEnvelopeJson: headEnvJson,
          completeHistoryVerified: false,
          reservedRecordSuperseded: false,
          hasGatewayCoverageGap: true,
          conflictAtHighestSequence: false
        };
      }
      try {
        const prevEnv = JSON.parse(td2.decode(prevBytes));
        const pv = await verifyEnvelopeV2(prevEnv);
        if (!pv.ok || prevEnv.id !== cursorPrev.id || prevEnv.digest !== cursorPrev.digest || !Number.isSafeInteger(cursorPrev.seq) || cursorPrev.seq < 0 || cursorPrev.seq !== earliestVerifiedSeq - 1) {
          return {
            status: "indeterminate",
            headSeq,
            headEnvelopeId: headEnv.id,
            headEnvelopeDigest: headEnv.digest,
            headEnvelopeJson: headEnvJson,
            completeHistoryVerified: false,
            reservedRecordSuperseded: false,
            hasGatewayCoverageGap: true,
            conflictAtHighestSequence: false
          };
        }
        earliestVerifiedSeq = Math.min(earliestVerifiedSeq, cursorPrev.seq);
        if (prevEnv.id === params.envelopeId || prevEnv.digest === params.envelopeDigest) {
          return {
            status: "committed",
            headSeq,
            headEnvelopeId: headEnv.id,
            headEnvelopeDigest: headEnv.digest,
            headEnvelopeJson: headEnvJson,
            matchedAtSeq: cursorPrev.seq,
            completeHistoryVerified: !hasGatewayCoverageGap,
            reservedRecordSuperseded: false,
            hasGatewayCoverageGap,
            conflictAtHighestSequence: false
          };
        }
        cursorPrev = prevEnv.payload?.prev;
        if (!cursorPrev) reachedPrevExhaustion = true;
      } catch {
        return {
          status: "indeterminate",
          headSeq,
          headEnvelopeId: headEnv.id,
          headEnvelopeDigest: headEnv.digest,
          headEnvelopeJson: headEnvJson,
          completeHistoryVerified: false,
          reservedRecordSuperseded: false,
          hasGatewayCoverageGap: true,
          conflictAtHighestSequence: false
        };
      }
    }
    const completeHistoryVerified = !hasGatewayCoverageGap && (reachedPrevExhaustion || typeof params.candidateSeq === "number" && earliestVerifiedSeq < params.candidateSeq || !headEnv.payload?.prev);
    const reservedRecordSuperseded = completeHistoryVerified && typeof params.candidateSeq === "number" && headSeq >= params.candidateSeq && (earliestVerifiedSeq < params.candidateSeq || reachedPrevExhaustion);
    if (headSeq > st.sequence) {
      this.state = {
        ...st,
        sequence: headSeq,
        lastEnvelopeJson: headEnvJson,
        lastEnvelopeId: headEnv.id,
        lastEnvelopeDigest: headEnv.digest
      };
      await this.persistState();
    }
    return {
      status: "absent",
      headSeq,
      headEnvelopeId: headEnv.id,
      headEnvelopeDigest: headEnv.digest,
      headEnvelopeJson: headEnvJson,
      completeHistoryVerified,
      reservedRecordSuperseded,
      hasGatewayCoverageGap,
      conflictAtHighestSequence: false
    };
  }
  /** Publishes a prepared IPNS bundle across eligible independent writers (`NS-2`/`NS-5`/`NS-6`). */
  async publishPreparedBundle(bundle, opts) {
    const st = await this.ensureMailboxState();
    const nowMs = this.nowMsFn();
    const routes = this.getWriteRoutes();
    const selection = selectEligibleIpnsWriters(routes, { nowMs, operation: "ipns:write" });
    if (selection.eligible.length === 0) {
      const detailMsg = selection.skipped.map((s) => `${s.route.url}: ${s.reason}`).join("; ") || "no eligible IPNS writers";
      throw new TransportFailureError(
        `refused: no eligible IPNS writer ready (${detailMsg})`,
        {
          stage: "preflight-or-network",
          operation: "ipns:write",
          host: routes[0]?.url ?? this._routingUrl,
          status: selection.scopeDenied ? 403 : 429,
          exposedRetryAfterSec: selection.skipped[0]?.cooldownRemainingMs > 0 ? Math.ceil(selection.skipped[0].cooldownRemainingMs / 1e3) : null,
          opaqueNetworkError: false,
          scopeDenied: selection.scopeDenied,
          indeterminateOutcome: false
        }
      );
    }
    const attemptsPerWriter = this.putMaxAttempts ?? (selection.eligible.length > 1 ? 1 : void 0);
    let lastError = null;
    for (const writer of selection.eligible) {
      try {
        for (const dep of bundle.signedDependencies) {
          await publishIpnsRecordDelegated(writer.url, dep.ipnsName, dep.recordBytes, this.fetchImpl, {
            stage: "dependency-put",
            throttleScope: writer.throttleScope,
            maxAttempts: attemptsPerWriter,
            nowMs,
            randomFn: this.randomFn,
            sleepImpl: this.sleepImpl
          });
        }
        await publishIpnsRecordDelegated(writer.url, bundle.ipnsName, bundle.recordBytes, this.fetchImpl, {
          stage: "head-put",
          throttleScope: writer.throttleScope,
          maxAttempts: attemptsPerWriter,
          nowMs,
          randomFn: this.randomFn,
          sleepImpl: this.sleepImpl
        });
        this.state = {
          ...st,
          sequence: Math.max(st.sequence, bundle.seq),
          lastEnvelopeJson: bundle.envJson,
          lastEnvelopeId: bundle.envelope.id,
          lastEnvelopeDigest: bundle.envelope.digest
        };
        if (!opts?.skipPersistState) {
          await this.persistState();
        }
        return {
          ipnsName: bundle.ipnsName,
          seq: bundle.seq,
          envelope: bundle.envelope,
          committedWriterUrl: writer.url,
          dependencyCount: bundle.signedDependencies.length
        };
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (err instanceof TransportFailureError && err.detail.indeterminateOutcome && err.detail.stage === "head-put") {
          throw err;
        }
      }
    }
    throw lastError ?? new Error("refused: all eligible IPNS writers failed");
  }
  /**
   * Executes linearizable per-signing-mailbox head reservation, fencing, verification, and
   * publication following `verdant/contribution/gateway-send-decision/2` (`NS-9`).
   */
  async publishWithMailboxReservation(identity, params) {
    const stInitial = await this.ensureMailboxState();
    const mailboxId = stInitial.keypair.ipnsName;
    const store = this.reservationStore;
    const writerId = params.writerId ?? this.writerId;
    const eventId = params.idempotencyKey ?? `evt-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 10)}`;
    for (let attempt = 0; attempt < 32; attempt++) {
      const acq = await store.acquireReservation({
        mailboxId,
        eventId,
        writerId,
        threadId: params.threadId,
        originalAudience: params.originalAudience,
        destinationKeyId: params.destinationKeyId
      });
      if (acq.status === "other-reserved") {
        if (params.waitIfBusy && store.waitForActiveTurn) {
          const waited = await store.waitForActiveTurn(mailboxId);
          if (waited) continue;
        }
        const decision = evaluateGatewayMailboxDecision({ otherEventReserved: true });
        return {
          ok: false,
          decision,
          ipnsName: mailboxId,
          reservedByEventId: acq.reservation.eventId,
          reservation: acq.reservation,
          error: `Waiting for mailbox reservation held by ${acq.reservation.eventId}`
        };
      }
      let res = acq.reservation;
      let myFenceToken = res.fenceToken;
      const endTurn = store.beginActiveTurn ? store.beginActiveTurn(mailboxId) : () => {
      };
      try {
        if (res.outcomeUnknown) {
          const rec = await this.reconcileHead({
            envelopeId: res.envelopeId ?? "",
            envelopeDigest: res.envelopeDigest ?? "",
            candidateSeq: res.nextSequence
          });
          if (rec.status === "committed" && rec.headEnvelopeId && rec.headEnvelopeDigest && rec.headEnvelopeJson) {
            const decision = evaluateGatewayMailboxDecision({ verifiedCommittedRecord: true });
            await store.commitCheckpointAndRelease({
              mailboxId,
              reservationId: res.reservationId,
              fenceToken: myFenceToken,
              sequence: rec.headSeq,
              envelopeId: rec.headEnvelopeId,
              digest: rec.headEnvelopeDigest,
              envelopeJson: rec.headEnvelopeJson
            });
            const headEnv = JSON.parse(rec.headEnvelopeJson);
            const curSt = await this.ensureMailboxState();
            this.state = {
              ...curSt,
              sequence: Math.max(curSt.sequence, rec.headSeq),
              lastEnvelopeJson: rec.headEnvelopeJson,
              lastEnvelopeId: rec.headEnvelopeId,
              lastEnvelopeDigest: rec.headEnvelopeDigest
            };
            await this.persistState();
            return {
              ok: true,
              decision,
              ipnsName: mailboxId,
              seq: res.nextSequence,
              envelope: headEnv,
              dependencyCount: res.signedDependencies?.length ?? 0
            };
          }
          const verifiedSafeParentForReprepare = Boolean(
            rec.completeHistoryVerified && rec.headSeq >= res.verifiedParentSeq && rec.headEnvelopeId && rec.headEnvelopeDigest && rec.headEnvelopeJson
          );
          if (rec.reservedRecordSuperseded && verifiedSafeParentForReprepare) {
            res = await store.fenceReservation({
              mailboxId,
              eventId,
              writerId,
              expectedFenceToken: myFenceToken
            });
            myFenceToken = res.fenceToken;
            evaluateGatewayMailboxDecision({
              verifiedSafeCurrentParent: true,
              priorAttemptFenced: true,
              reservedRecordSuperseded: true
            });
            await store.saveCheckpoint({
              schema: "verdant/mailbox-checkpoint/1",
              mailboxId,
              sequence: rec.headSeq,
              fenceToken: myFenceToken,
              envelopeId: rec.headEnvelopeId,
              digest: rec.headEnvelopeDigest,
              envelopeJson: rec.headEnvelopeJson,
              updatedAt: (/* @__PURE__ */ new Date()).toISOString()
            });
            const curSt = await this.ensureMailboxState();
            this.state = {
              ...curSt,
              sequence: rec.headSeq,
              lastEnvelopeJson: rec.headEnvelopeJson,
              lastEnvelopeId: rec.headEnvelopeId,
              lastEnvelopeDigest: rec.headEnvelopeDigest
            };
            await this.persistState();
            res = await store.runLocked(
              mailboxId,
              () => store.saveReservation(
                {
                  ...res,
                  verifiedParentSeq: rec.headSeq,
                  verifiedParentEnvelopeId: rec.headEnvelopeId,
                  verifiedParentEnvelopeDigest: rec.headEnvelopeDigest,
                  verifiedParentEnvelopeJson: rec.headEnvelopeJson,
                  nextSequence: rec.headSeq + 1
                },
                { expectedFenceToken: myFenceToken }
              )
            );
          } else {
            const verifiedSafeCurrentParentForRetry = Boolean(
              !rec.conflictAtHighestSequence && (res.verifiedParentSeq === 0 && (rec.headSeq === 0 || rec.status === "absent" && !rec.headEnvelopeDigest) || rec.headSeq === res.verifiedParentSeq && (!res.verifiedParentEnvelopeDigest || rec.headEnvelopeDigest === res.verifiedParentEnvelopeDigest))
            );
            const sameReservedRecord = Boolean(
              res.candidateRecordBase64 && res.envelopeId && res.envelopeDigest && res.envelopeJson
            );
            const decision = evaluateGatewayMailboxDecision({
              outcomeUnknown: true,
              verifiedSafeCurrentParent: verifiedSafeCurrentParentForRetry,
              sameReservedRecord
            });
            if (decision === "keepReservationAndReconcile") {
              return {
                ok: false,
                decision,
                ipnsName: mailboxId,
                outcomeUnknown: true,
                reservation: res,
                error: "Mailbox reservation preserved pending authoritative head reconciliation"
              };
            }
          }
        }
        if (evaluateGatewayMailboxDecision({
          reservationOwned: true,
          preparedBytesPersisted: Boolean(res.candidateRecordBase64 && res.envelopeJson)
        }) === "prepareReservedRecord") {
          try {
            const liveRec = await this.reconcileHead({
              envelopeId: res.verifiedParentEnvelopeId ?? "",
              envelopeDigest: res.verifiedParentEnvelopeDigest ?? ""
            });
            if (liveRec.headEnvelopeJson && liveRec.headSeq > (this.state?.sequence ?? 0)) {
              await store.saveCheckpoint({
                schema: "verdant/mailbox-checkpoint/1",
                mailboxId,
                sequence: liveRec.headSeq,
                fenceToken: myFenceToken,
                envelopeId: liveRec.headEnvelopeId,
                digest: liveRec.headEnvelopeDigest,
                envelopeJson: liveRec.headEnvelopeJson,
                updatedAt: (/* @__PURE__ */ new Date()).toISOString()
              });
              const curSt = await this.ensureMailboxState();
              this.state = {
                ...curSt,
                sequence: liveRec.headSeq,
                lastEnvelopeJson: liveRec.headEnvelopeJson,
                lastEnvelopeId: liveRec.headEnvelopeId,
                lastEnvelopeDigest: liveRec.headEnvelopeDigest
              };
            }
            const bundle2 = await this.prepareEnvelopeBundle(identity, {
              ...params,
              idempotencyKey: eventId
            });
            const serializedDeps = bundle2.signedDependencies.map((d) => ({
              ipnsName: d.ipnsName,
              recordBase64: encodeBytesBase64(d.recordBytes),
              role: d.role,
              partRef: d.partRef
            }));
            res = await store.runLocked(
              mailboxId,
              () => store.saveReservation(
                {
                  ...res,
                  verifiedParentSeq: bundle2.seq - 1,
                  ...bundle2.prev ? {
                    verifiedParentEnvelopeId: bundle2.prev.id,
                    verifiedParentEnvelopeDigest: bundle2.prev.digest
                  } : {},
                  nextSequence: bundle2.seq,
                  envelopeId: bundle2.envelope.id,
                  envelopeDigest: bundle2.envelope.digest,
                  envelopeJson: bundle2.envJson,
                  candidateRecordBase64: encodeBytesBase64(bundle2.recordBytes),
                  signedDependencies: serializedDeps,
                  ...bundle2.prev ? { prev: bundle2.prev } : {},
                  state: "prepared",
                  outcomeUnknown: false
                },
                { expectedFenceToken: myFenceToken }
              )
            );
          } catch (prepErr) {
            if (res.state === "reserved" && !res.candidateRecordBase64 && !res.outcomeUnknown) {
              await store.releaseReservation?.(mailboxId, res.reservationId, myFenceToken)?.catch(() => void 0);
            }
            throw prepErr;
          }
        }
        const envelope = JSON.parse(res.envelopeJson);
        const bundle = {
          idempotencyKey: eventId,
          ipnsName: mailboxId,
          seq: res.nextSequence,
          envelope,
          envJson: res.envelopeJson,
          recordBytes: decodeBytesBase64(res.candidateRecordBase64),
          signedDependencies: (res.signedDependencies ?? []).map((d) => ({
            ipnsName: d.ipnsName,
            recordBytes: decodeBytesBase64(d.recordBase64),
            role: d.role,
            partRef: d.partRef
          })),
          ...res.prev ? { prev: res.prev } : {}
        };
        await store.runLocked(mailboxId, async () => {
          const latest = await store.loadReservation(mailboxId);
          if (!latest || latest.reservationId !== res.reservationId || latest.fenceToken !== myFenceToken) {
            throw new Error(
              `refused ERR_STALE_FENCE_TOKEN: reservation fence changed before publish (mine=${myFenceToken}, active=${latest?.fenceToken ?? "none"})`
            );
          }
          await store.saveReservation(
            { ...latest, state: "publishing" },
            { expectedFenceToken: myFenceToken }
          );
        });
        try {
          const pubRes = await this.publishPreparedBundle(bundle, { skipPersistState: true });
          await store.commitCheckpointAndRelease({
            mailboxId,
            reservationId: res.reservationId,
            fenceToken: myFenceToken,
            sequence: bundle.seq,
            envelopeId: bundle.envelope.id,
            digest: bundle.envelope.digest,
            envelopeJson: bundle.envJson
          });
          const curSt = await this.ensureMailboxState();
          this.state = {
            ...curSt,
            sequence: Math.max(curSt.sequence, bundle.seq),
            lastEnvelopeJson: bundle.envJson,
            lastEnvelopeId: bundle.envelope.id,
            lastEnvelopeDigest: bundle.envelope.digest
          };
          await this.persistState();
          return {
            ok: true,
            decision: evaluateGatewayMailboxDecision({ verifiedCommittedRecord: true }),
            ipnsName: pubRes.ipnsName,
            seq: pubRes.seq,
            envelope: pubRes.envelope,
            committedWriterUrl: pubRes.committedWriterUrl,
            dependencyCount: pubRes.dependencyCount
          };
        } catch (err) {
          const detail = err instanceof TransportFailureError ? err.detail : void 0;
          const isUnknown = Boolean(detail?.indeterminateOutcome && detail?.stage === "head-put");
          await store.runLocked(mailboxId, async () => {
            const latest = await store.loadReservation(mailboxId);
            if (!latest || latest.reservationId !== res.reservationId || latest.fenceToken !== myFenceToken) {
              throw new Error(
                `refused ERR_STALE_FENCE_TOKEN: reservation fenced during publish error`
              );
            }
            await store.saveReservation(
              {
                ...latest,
                state: isUnknown ? "unknown" : "prepared",
                outcomeUnknown: isUnknown
              },
              { expectedFenceToken: myFenceToken }
            );
          });
          return {
            ok: false,
            decision: isUnknown ? evaluateGatewayMailboxDecision({ outcomeUnknown: true }) : evaluateGatewayMailboxDecision({ reservationOwned: true, preparedBytesPersisted: true }),
            ipnsName: mailboxId,
            outcomeUnknown: isUnknown,
            reservation: await store.loadReservation(mailboxId) ?? res,
            error: err instanceof Error ? err.message : "IPNS publish failed",
            failureDetail: detail
          };
        }
      } finally {
        endTurn();
      }
    }
    const finalDecision = evaluateGatewayMailboxDecision({ otherEventReserved: true });
    return {
      ok: false,
      decision: finalDecision,
      ipnsName: mailboxId,
      error: "Mailbox reservation contention limit reached"
    };
  }
  async publishEnvelopeSerialized(identity, params) {
    const res = await this.publishWithMailboxReservation(identity, {
      ...params,
      waitIfBusy: true
    });
    if (res.ok && res.envelope && res.seq !== void 0) {
      return {
        ipnsName: res.ipnsName,
        seq: res.seq,
        envelope: res.envelope,
        committedWriterUrl: res.committedWriterUrl ?? this._routingUrl,
        dependencyCount: res.dependencyCount ?? 0
      };
    }
    if (res.failureDetail) {
      throw new TransportFailureError(res.error ?? "IPNS publish failed", res.failureDetail);
    }
    throw new Error(res.error ?? "IPNS publish failed");
  }
  /**
   * Polls a peer's public-IPFS `k51…` IPNS V2 mailbox, walks `prev` locators back to any
   * previously seen digest (offline catch-up!), cryptographically verifies every Ed25519
   * IPNS V2 record AND inner P-256/BLAKE3 `verdant/envelope/2`, and returns new verified
   * envelopes in chronological order (oldest -> newest).
   */
  async pollPeerMailbox(peerIpnsName, opts) {
    const seenDigests = this.seenDigestsByPeer.get(peerIpnsName) ?? /* @__PURE__ */ new Set();
    this.seenDigestsByPeer.set(peerIpnsName, seenDigests);
    const refused = [];
    let headDec = null;
    let headEmbeddedBytes = null;
    let headWinnerGatewayUrl = null;
    const durable = Boolean(opts?.beforeMarkVerified);
    if (this.readGateways?.length || durable) {
      const durableHead = durable ? await readVerifiedMailboxHead(peerIpnsName) : null;
      const cachedBytes = durableHead ?? this.cachedHeadBytesByPeer.get(peerIpnsName);
      const routes = this.readGateways?.length ? this.readGateways : [{ url: this.routingUrl }];
      const race = await raceGatewaysForNewestIpnsRecord(peerIpnsName, routes, {
        fetchImpl: this.fetchImpl,
        ...cachedBytes ? { cached: { recordBytes: cachedBytes } } : {}
      });
      for (const r of race.refusedGateways) {
        refused.push(`${r.url}: ${r.reason}`);
      }
      if (race.conflictAtHighestSequence) {
        if (durable) {
          for (const record of race.conflictingRecords ?? []) await commitVerifiedMailboxHead(peerIpnsName, record);
        }
        refused.push(`conflict at highest sequence (${race.conflictingValues.length} distinct values)`);
        return {
          ipnsName: peerIpnsName,
          headSeq: this.lastSeqByPeer.get(peerIpnsName) ?? 0,
          envelopes: [],
          recoveredFromPrev: 0,
          refused
        };
      }
      if (!race.winner || !race.winner.record.embeddedBytes) {
        return {
          ipnsName: peerIpnsName,
          headSeq: this.lastSeqByPeer.get(peerIpnsName) ?? 0,
          envelopes: [],
          recoveredFromPrev: 0,
          refused: refused.length > 0 ? refused : ["no valid IPNS V2 record across gateways"]
        };
      }
      const retained = durable ? await commitVerifiedMailboxHead(peerIpnsName, race.winner.rawBytes) : { bytes: race.winner.rawBytes, conflict: false };
      if (!retained.bytes || retained.conflict) {
        refused.push(retained.conflict ? "conflict at highest retained sequence" : "no unexpired retained head");
        return { ipnsName: peerIpnsName, headSeq: this.lastSeqByPeer.get(peerIpnsName) ?? 0, envelopes: [], recoveredFromPrev: 0, refused };
      }
      headDec = retained.bytes === race.winner.rawBytes ? race.winner.record : await verifyAndDecodeIpnsV2Record(peerIpnsName, retained.bytes);
      if (!headDec.ok || !headDec.embeddedBytes) {
        throw new Error("Refused unverified durable mailbox head.");
      }
      this.cachedHeadBytesByPeer.set(peerIpnsName, retained.bytes);
      headEmbeddedBytes = headDec.embeddedBytes;
      headWinnerGatewayUrl = race.winner.source === "gateway" ? race.winner.gatewayUrl : null;
    } else {
      const cooldownMs = getGatewayCooldownRemainingMs(this.routingUrl);
      if (cooldownMs > 0) {
        return {
          ipnsName: peerIpnsName,
          headSeq: this.lastSeqByPeer.get(peerIpnsName) ?? 0,
          envelopes: [],
          recoveredFromPrev: 0,
          refused: [`HTTP 429 cooldown (${Math.ceil(cooldownMs / 1e3)}s remaining)`]
        };
      }
      const headUrl = ipnsHeadReadUrl(this.routingUrl, peerIpnsName, this.via);
      let res = await this.fetchImpl(headUrl, {
        headers: { Accept: "application/vnd.ipfs.ipns-record" },
        cache: "no-store"
      });
      if (res.status === 429) {
        markGatewayRateLimited(this.routingUrl, res.headers?.get?.("Retry-After") ?? null);
        return {
          ipnsName: peerIpnsName,
          headSeq: this.lastSeqByPeer.get(peerIpnsName) ?? 0,
          envelopes: [],
          recoveredFromPrev: 0,
          refused: [`HTTP 429`]
        };
      }
      if (res.ok) {
        clearGatewayCooldown(this.routingUrl);
        const ageSec = Number(res.headers?.get?.("age") ?? "0");
        const cc = res.headers?.get?.("cache-control") ?? "";
        const maxAgeMatch = /max-age=(\d+)/i.exec(cc);
        const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 60;
        if (Number.isFinite(ageSec) && ageSec >= maxAgeSec && !isGatewayRateLimited(this.routingUrl)) {
          await new Promise((resolve) => setTimeout(resolve, 900));
          const refreshed = await this.fetchImpl(headUrl, {
            headers: { Accept: "application/vnd.ipfs.ipns-record" },
            cache: "no-store"
          });
          if (refreshed.status === 429) {
            markGatewayRateLimited(this.routingUrl, refreshed.headers?.get?.("Retry-After") ?? null);
          } else if (refreshed.ok) {
            res = refreshed;
          }
        }
      }
      if (!res.ok) {
        return {
          ipnsName: peerIpnsName,
          headSeq: this.lastSeqByPeer.get(peerIpnsName) ?? 0,
          envelopes: [],
          recoveredFromPrev: 0,
          refused: [`HTTP ${res.status}`]
        };
      }
      const rawBytes = new Uint8Array(await res.arrayBuffer());
      const decoded = await verifyAndDecodeIpnsV2Record(peerIpnsName, rawBytes);
      if (!decoded.ok || !decoded.embeddedBytes) {
        return {
          ipnsName: peerIpnsName,
          headSeq: this.lastSeqByPeer.get(peerIpnsName) ?? 0,
          envelopes: [],
          recoveredFromPrev: 0,
          refused: [`IPNS V2 refused: ${decoded.reason}`]
        };
      }
      this.cachedHeadBytesByPeer.set(peerIpnsName, rawBytes);
      headDec = decoded;
      headEmbeddedBytes = decoded.embeddedBytes;
    }
    const headSeq = headDec.sequence ?? 0;
    const prevSeq = this.lastSeqByPeer.get(peerIpnsName) ?? 0;
    if (headSeq > 0 && headSeq <= prevSeq) {
      return { ipnsName: peerIpnsName, headSeq: prevSeq, envelopes: [], recoveredFromPrev: 0, refused };
    }
    const collected = [];
    let recoveredFromPrev = 0;
    let walkComplete = true;
    const refusedBefore = refused.length;
    const ingestRaw = async (rawBytes, expectedDigest) => {
      let parsed;
      try {
        parsed = JSON.parse(td2.decode(rawBytes));
      } catch {
        refused.push("malformed envelope JSON");
        return null;
      }
      const v = await verifyEnvelopeV2(parsed, { seenNonces: /* @__PURE__ */ new Set() });
      if (!v.ok) {
        refused.push(`${v.code}: ${v.reason}`);
        return null;
      }
      if (expectedDigest && v.envelope.digest !== expectedDigest) {
        refused.push(`prev digest mismatch (${v.envelope.digest} != ${expectedDigest})`);
        return null;
      }
      if (seenDigests.has(v.envelope.digest)) {
        return null;
      }
      await opts?.beforeMarkVerified?.(v.envelope);
      if (!opts?.headOnly) seenDigests.add(v.envelope.digest);
      return v.envelope;
    };
    const headEnv = await ingestRaw(headEmbeddedBytes);
    if (headEnv && opts?.onVerifiedEnvelope) {
      await opts.onVerifiedEnvelope(headEnv).catch(() => {
      });
    }
    if (opts?.headOnly) {
      return { ipnsName: peerIpnsName, headSeq, envelopes: [], recoveredFromPrev: 0, refused };
    }
    const maxDepth = typeof opts?.maxPrevDepth === "number" && Number.isFinite(opts.maxPrevDepth) ? Math.max(0, Math.floor(opts.maxPrevDepth)) : Number.POSITIVE_INFINITY;
    const partGatewayOrder = Array.from(
      /* @__PURE__ */ new Set([
        ...headWinnerGatewayUrl ? [headWinnerGatewayUrl.replace(/\/+$/, "")] : [],
        ...(this.readGateways ?? []).map((g2) => g2.url.replace(/\/+$/, "")),
        this.routingUrl.replace(/\/+$/, "")
      ])
    ).filter(Boolean);
    const fetchPart = async (part) => {
      for (const baseUrl of partGatewayOrder) {
        const bytes = await fetchPartRecord(baseUrl, part.ipns, this.fetchImpl, this.via);
        if (bytes) return bytes;
      }
      return null;
    };
    let remaining = maxDepth;
    const walkFrom = async (start) => {
      let cursor = start;
      const walkStore = {
        has: async (digest) => seenDigests.has(digest),
        cursor: async () => cursor,
        commit: async (_id, events, nextAt) => {
          for (const item of events) {
            if (!seenDigests.has(item.digest)) {
              try {
                await opts?.beforeMarkVerified?.(item.envelope);
              } catch (error) {
                if (cursor) this.resumePrevByPeer.set(peerIpnsName, cursor);
                throw error;
              }
              seenDigests.add(item.digest);
              collected.push(item.envelope);
              recoveredFromPrev += 1;
              if (opts?.onVerifiedEnvelope) await opts.onVerifiedEnvelope(item.envelope).catch(() => {
              });
            }
          }
          cursor = nextAt;
        }
      };
      while (cursor && remaining > 0) {
        const stepChunk = Math.min(opts?.onVerifiedEnvelope || opts?.beforeMarkVerified ? 1 : CHUNK, remaining);
        const res = await walkChunk({
          mailbox: { id: peerIpnsName, resolveHead: async () => cursor },
          store: walkStore,
          fetchPart,
          verifyEnvelope,
          chunk: stepChunk
        });
        if (Number.isFinite(remaining)) remaining -= res.kept;
        if (res.state === "refused") {
          refused.push(`prev recovery refused (${res.code ?? "ERR_PREV_MISMATCH"}): ${res.why ?? "verification failed"}`);
          walkComplete = false;
          return cursor ?? null;
        }
        if (res.state === "stop") break;
      }
      if (cursor && remaining === 0) {
        walkComplete = false;
        return cursor;
      }
      return null;
    };
    if (headEnv) {
      collected.push(headEnv);
      const startPrev = headEnv.payload?.prev;
      if (startPrev && startPrev.parts?.length) {
        const failedAt = await walkFrom(startPrev);
        if (failedAt) this.resumePrevByPeer.set(peerIpnsName, failedAt);
      }
    }
    const resume = this.resumePrevByPeer.get(peerIpnsName);
    if (resume && walkComplete && maxDepth > 0) {
      const failedAgain = await walkFrom(resume);
      if (failedAgain) this.resumePrevByPeer.set(peerIpnsName, failedAgain);
      else this.resumePrevByPeer.delete(peerIpnsName);
    }
    if (refused.length > refusedBefore) walkComplete = false;
    if (headSeq > prevSeq && walkComplete) {
      this.lastSeqByPeer.set(peerIpnsName, Math.max(headSeq, this.lastSeqByPeer.get(peerIpnsName) ?? 0));
    }
    collected.reverse();
    return {
      ipnsName: peerIpnsName,
      headSeq: Math.max(headSeq, prevSeq),
      envelopes: collected,
      recoveredFromPrev,
      refused
    };
  }
};
export {
  HELPER_AUTHORIZATION_SCHEMA,
  HELPER_JOIN_REQUEST_SCHEMA,
  push_engine_exports as PushEngine,
  VerdantIpnsMailboxClient,
  blake3,
  createEd25519IpnsKeypair,
  createHelperInviteLink,
  createSignedEnvelopeV2,
  createSignedHelperAuthorization,
  createSignedHelperRevocation,
  createSignedIpnsV2Record,
  encodeIdentityCidV1,
  jcs,
  openChatPayload,
  sealChatPayload,
  verifyAndDecodeIpnsV2Record,
  verifyEnvelopeV2,
  verifyHelperJoinRequest
};
