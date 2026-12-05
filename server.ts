/**
 * Verdant Stateless IPNS & Model-Drift Proxy + Dev/Prod Host
 *
 * Strictly stateless multi-profile host:
 *  - Holds ZERO Verdant private keys and ZERO fixed helper identities.
 *  - Every helper profile is dynamically provisioned in its own browser-isolated
 *    sandbox from a VerdantUI `#helper-invite=` join link.
 *  - Exposes ONLY:
 *      GET  /api/verdant/status        (read-only runtime mode check)
 *      GET  /api/verdant/ipns/:name    (read-only IPNS router proxy with allowlist)
 *      PUT  /api/verdant/ipns/:name    (same-origin IPNS V2 signed-record relay)
 *      GET  /api/verdant/model-drift   (upstream Verdant Studio/VerdantUI SHA-256 check)
 */

import express from 'express';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PINNED_UPSTREAM_REGISTERS } from './src/verdant/studioModelBundle.ts';

const PORT = Number(process.env.PORT || 3000);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST_DIR = path.resolve(__dirname, 'dist');

const IPNS_GET_ROUTERS = [
  (name: string) => `https://ipfs.filebase.io/ipns/${encodeURIComponent(name)}?format=ipns-record`,
  (name: string) => `https://delegated-ipfs.dev/routing/v1/ipns/${encodeURIComponent(name)}`,
  (name: string) => `https://ipfs.r4labs.org/ipns/${encodeURIComponent(name)}?format=ipns-record`,
];
const IPNS_PUT_URL = (name: string) =>
  `https://delegated-ipfs.dev/routing/v1/ipns/${encodeURIComponent(name)}`;
const SAFE_IPNS_NAME_RE = /^[a-z0-9]{20,128}$/i;

function base32DecodeSimple(str: string): Uint8Array {
  const alpha = 'abcdefghijklmnopqrstuvwxyz234567';
  let bits = 0;
  let val = 0;
  const out: number[] = [];
  for (let i = 0; i < str.length; i += 1) {
    const idx = alpha.indexOf(str[i]);
    if (idx < 0) continue;
    val = (val << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out.push((val >> bits) & 0xff);
    }
  }
  return new Uint8Array(out);
}

function extractInlinePayloadFromIpnsRecord(raw: Uint8Array): Uint8Array | null {
  const latin1 = Buffer.from(raw).toString('latin1');
  const m = latin1.match(/\/ipfs\/(b[a-z2-7]+)/);
  if (!m) return null;
  const cid = base32DecodeSimple(m[1].slice(1));
  let off = 0;
  for (let k = 0; k < 3; k += 1) {
    while (off < cid.length && (cid[off] & 0x80) !== 0) off += 1;
    off += 1;
  }
  let len = 0;
  let shift = 0;
  while (off < cid.length) {
    const b = cid[off++];
    len |= (b & 0x7f) << shift;
    if ((b & 0x80) === 0) break;
    shift += 7;
  }
  if (len <= 0 || off + len > cid.length) return null;
  return cid.subarray(off, off + len);
}

async function fetchIpnsRecordFastFromRouters(
  ipnsName: string,
  isHead: boolean,
  timeoutMs = 4_500,
): Promise<Uint8Array | null> {
  const attempts = IPNS_GET_ROUTERS.map(async (buildUrl) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(buildUrl(ipnsName), {
        headers: { Accept: 'application/vnd.ipfs.ipns-record' },
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const bytes = new Uint8Array(await res.arrayBuffer());
      const payload = extractInlinePayloadFromIpnsRecord(bytes);
      if (!payload) throw new Error('Invalid IPNS inline payload');
      let issuedAt = '';
      if (isHead) {
        try {
          const env = JSON.parse(new TextDecoder().decode(payload)) as { issuedAt?: string };
          issuedAt = typeof env.issuedAt === 'string' ? env.issuedAt : '';
        } catch {
          issuedAt = '';
        }
      }
      return { bytes, issuedAt };
    } finally {
      clearTimeout(timer);
    }
  });

  if (!isHead) {
    try {
      const winner = await Promise.any(attempts);
      return winner.bytes;
    } catch {
      return null;
    }
  }

  return new Promise<Uint8Array | null>((resolve) => {
    let settledCount = 0;
    let resolved = false;
    let bestBytes: Uint8Array | null = null;
    let bestIssuedAt = '';
    let graceTimer: ReturnType<typeof setTimeout> | null = null;

    const finish = () => {
      if (resolved) return;
      resolved = true;
      if (graceTimer) clearTimeout(graceTimer);
      resolve(bestBytes);
    };

    for (const p of attempts) {
      p.then(
        (res) => {
          if (!bestBytes || res.issuedAt > bestIssuedAt) {
            bestBytes = res.bytes;
            bestIssuedAt = res.issuedAt;
          }
          if (!graceTimer && !resolved) {
            graceTimer = setTimeout(finish, 650);
          }
        },
        () => {
          // router failed or timed out
        },
      ).finally(() => {
        settledCount += 1;
        if (settledCount === attempts.length) {
          finish();
        }
      });
    }
  });
}

async function putIpnsRecord(
  ipnsName: string,
  recordBytes: Uint8Array,
): Promise<{ ok: boolean; status: number }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const body = new Uint8Array(recordBytes.byteLength);
    body.set(recordBytes);
    const res = await fetch(IPNS_PUT_URL(ipnsName), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/vnd.ipfs.ipns-record' },
      body,
      signal: controller.signal,
    });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 502 };
  } finally {
    clearTimeout(timer);
  }
}

function isSameOriginMutation(req: express.Request): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = (req.headers['x-forwarded-host'] ?? req.headers.host ?? '')
    .toString()
    .split(',')[0]
    .trim();
  if (!host) return false;
  try {
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/verdant/status', (_req, res) => {
    res.json({
      ok: true,
      mode: 'sandboxed-multi-profile',
      statelessProxy: true,
      ipnsProxy: true,
      modelDriftCheck: true,
    });
  });

  // Read-only IPNS router proxy so browser sandboxes never degrade on cross-origin CORS blocks
  app.get('/api/verdant/ipns/:name', async (req, res) => {
    const rawName = String(req.params.name || '').trim();
    if (!SAFE_IPNS_NAME_RE.test(rawName)) {
      res.status(400).json({ ok: false, error: 'Invalid IPNS name format' });
      return;
    }
    const isHead = req.query.head !== '0';
    const bytes = await fetchIpnsRecordFastFromRouters(rawName, isHead, 4_500);
    if (!bytes) {
      res.status(502).json({ ok: false, error: 'IPNS record unavailable from routers' });
      return;
    }
    res.setHeader('Content-Type', 'application/vnd.ipfs.ipns-record');
    res.setHeader(
      'Cache-Control',
      isHead ? 'no-store' : 'public, max-age=3600, immutable',
    );
    res.status(200).send(Buffer.from(bytes));
  });

  // Stateless same-origin IPNS V2 signed-record PUT proxy (never handles private keys)
  app.put(
    '/api/verdant/ipns/:name',
    express.raw({
      type: ['application/vnd.ipfs.ipns-record', 'application/octet-stream'],
      limit: '16kb',
    }),
    async (req, res) => {
      if (!isSameOriginMutation(req)) {
        res.status(403).json({ ok: false, error: 'Cross-origin request rejected' });
        return;
      }
      const rawName = String(req.params.name || '').trim();
      if (!SAFE_IPNS_NAME_RE.test(rawName)) {
        res.status(400).json({ ok: false, error: 'Invalid IPNS name format' });
        return;
      }
      const body = req.body;
      if (!Buffer.isBuffer(body) || body.byteLength === 0 || body.byteLength > 16_384) {
        res.status(400).json({ ok: false, error: 'Invalid IPNS V2 record payload size' });
        return;
      }
      const bytes = new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
      if (!extractInlinePayloadFromIpnsRecord(bytes)) {
        res.status(400).json({ ok: false, error: 'Payload is not a valid inline IPNS V2 record' });
        return;
      }
      const out = await putIpnsRecord(rawName, bytes);
      res.status(out.ok ? 200 : 502).json({ ok: out.ok, status: out.status, ipnsName: rawName });
    },
  );

  // Live SHA-256 drift verification against pinned upstream Verdant Studio & VerdantUI registers
  app.get('/api/verdant/model-drift', async (_req, res) => {
    const checkedAt = new Date().toISOString();
    const entries = await Promise.all(
      PINNED_UPSTREAM_REGISTERS.map(async (reg) => {
        const url = `https://raw.githubusercontent.com/${reg.repo}/main/${reg.path}`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 6_000);
        try {
          const r = await fetch(url, {
            headers: { Accept: 'text/plain, application/json' },
            signal: controller.signal,
          });
          if (!r.ok) {
            return {
              id: reg.id,
              repo: reg.repo,
              path: reg.path,
              pinnedSha256: reg.pinnedSha256,
              pinnedBytes: reg.pinnedBytes,
              upstreamSha256: null,
              upstreamBytes: null,
              status: 'unreachable' as const,
            };
          }
          const buf = Buffer.from(await r.arrayBuffer());
          const upstreamSha256 = createHash('sha256').update(buf).digest('hex');
          return {
            id: reg.id,
            repo: reg.repo,
            path: reg.path,
            pinnedSha256: reg.pinnedSha256,
            pinnedBytes: reg.pinnedBytes,
            upstreamSha256,
            upstreamBytes: buf.byteLength,
            status: upstreamSha256 === reg.pinnedSha256 ? ('in-sync' as const) : ('drifted' as const),
          };
        } catch {
          return {
            id: reg.id,
            repo: reg.repo,
            path: reg.path,
            pinnedSha256: reg.pinnedSha256,
            pinnedBytes: reg.pinnedBytes,
            upstreamSha256: null,
            upstreamBytes: null,
            status: 'unreachable' as const,
          };
        } finally {
          clearTimeout(timer);
        }
      }),
    );

    const inSyncCount = entries.filter((e) => e.status === 'in-sync').length;
    const driftedCount = entries.filter((e) => e.status === 'drifted').length;
    const unreachableCount = entries.filter((e) => e.status === 'unreachable').length;
    const overallStatus =
      driftedCount > 0
        ? 'drifted'
        : unreachableCount === entries.length
          ? 'error'
          : 'in-sync';

    res.json({
      checkedAt,
      checking: false,
      overallStatus,
      inSyncCount,
      driftedCount,
      unreachableCount,
      entries,
      errorMessage: unreachableCount === entries.length ? 'Unable to reach GitHub raw endpoints' : null,
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(DIST_DIR));
    app.use((req, res, next) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(DIST_DIR, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[verdant-runtime] Listening on http://0.0.0.0:${PORT} (stateless multi-profile host)`,
    );
  });
}

void startServer();
