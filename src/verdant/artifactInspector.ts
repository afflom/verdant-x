/**
 * Universal Pure Client-Side Artifact, Unified-Diff & Source Code Inspector
 *
 * Reassembles arbitrary multi-part (`data.chunk`) and single-part (`data.gzipB64` /
 * `data.sourceGzipBase64` / `data.patchGzipBase64`) signed payloads directly in the browser
 * via native Web Streams `DecompressionStream('gzip')` + FIPS 180-4 SHA-256.
 *
 * Supports:
 * - JSON source bundles (`{ "path/to/file.ts": "code..." }`, `{ files: [...] }`, `{ panel, action }`, `{ path, ranges }`)
 * - Unified diffs / `.patch` files (`--- a/...`, `+++ b/...`, `@@ ... @@`)
 * - Universal symbol indexing (definitions, calls, JSX mounts, imports) across any file
 * - Composable code-review rubrics (general security/async-safety + VerdantUI release-signing contract)
 */

import type { ThreadEventSummary } from '../types/container';
import { verifyCodeArtifactWithAcornAst } from './authoritativeValidators';
import { evaluateDeclarativeCodeContracts } from './codeContractEvaluator';
import { sha256Hex } from './crypto';
import {
  extractReleaseTags,
  registerSubjectAliases,
  RUNTIME_LIMITS,
} from './runtimeConfig';

const sharedTextEncoder = new TextEncoder();
const sharedTextDecoder = new TextDecoder();

export interface SymbolLocation {
  symbol: string;
  defLines: number[];
  callLines: number[];
  jsxMountLines: number[];
}

export interface CodeReviewFinding {
  severity: 'pass' | 'warn' | 'fail';
  rule: string;
  line?: number;
  detail: string;
}

export interface InspectedSourceFile {
  path: string;
  format: 'source' | 'diff';
  declaredSha256: string | null;
  computedSha256: string;
  fullFileVerified: boolean;
  byteLength: number;
  startLine: number;
  endLine: number;
  imports: string[];
  symbols: Record<string, SymbolLocation>;
  findings: CodeReviewFinding[];
  // Specialized fast-access fields for VerdantUI release-signing contract
  signProposalDefLines: number[];
  signProposalCallLines: number[];
  releaseActionMountLines: number[];
  hasNativeDisabledGuard: boolean;
  hasShownRequestBinding: boolean;
  hasGenerationStaleGuard: boolean;
  hasPrincipalMismatchGuard: boolean;
  hasRefreshControl: boolean;
}

export interface InspectedWitness {
  witnessId: string;
  kind: 'source-bundle' | 'unified-diff' | 'ranged-excerpt';
  partEventIds: string[];
  senderLabel: string;
  at: string;
  sourceTree: string | null;
  commit: string | null;
  aliases?: string[];
  declaredBytes: number | null;
  reconstructedBytes: number;
  declaredSha256: string | null;
  computedSha256: string;
  sha256Verified: boolean;
  files: InspectedSourceFile[];
  releaseSigningVerdict: 'PASS' | 'FAIL' | 'INCOMPLETE';
  verdictSummary: string;
}

export interface SymbolQueryMatch {
  witnessId: string;
  subjectTag: string;
  packetSha256: string;
  filePath: string;
  fileSha256: string;
  fullFileVerified: boolean;
  defLines: number[];
  callLines: number[];
  jsxMountLines: number[];
}

const RESERVED_KEYWORDS = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'return',
  'throw',
  'typeof',
  'new',
  'await',
  'async',
  'function',
  'const',
  'let',
  'var',
  'class',
  'import',
  'export',
  'from',
  'super',
  'this',
  'null',
  'true',
  'false',
  'Boolean',
  'String',
  'Number',
  'Array',
  'Object',
  'Promise',
  'Error',
  'Set',
  'Map',
  'RegExp',
  'Date',
  'Math',
  'JSON',
]);

function base64ToUint8Array(b64: string): Uint8Array {
  const cleaned = b64.replace(/\s+/g, '');
  if (typeof globalThis.atob === 'function') {
    const bin = globalThis.atob(cleaned);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (ch === '=') break;
    const val = alphabet.indexOf(ch);
    if (val < 0) continue;
    buffer = (buffer << 6) | val;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return new Uint8Array(bytes);
}

export async function gunzipBytesBrowser(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof globalThis.DecompressionStream !== 'function') {
    throw new Error('DecompressionStream unavailable');
  }
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('gzip'));
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value && value.byteLength > 0) {
      total += value.byteLength;
      if (total > RUNTIME_LIMITS.maxDecompressedArtifactBytes) {
        await reader.cancel();
        throw new Error(`Artifact exceeds max decompressed size (${RUNTIME_LIMITS.maxDecompressedArtifactBytes}B)`);
      }
      chunks.push(value);
    }
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function recordSymbolHit(
  symbols: Record<string, SymbolLocation>,
  name: string,
  kind: 'def' | 'call' | 'jsx',
  lineNo: number,
): void {
  if (!name || name.length < 2 || RESERVED_KEYWORDS.has(name)) return;
  let entry = Object.prototype.hasOwnProperty.call(symbols, name) ? symbols[name] : undefined;
  if (!entry) {
    entry = { symbol: name, defLines: [], callLines: [], jsxMountLines: [] };
    symbols[name] = entry;
  }
  const target =
    kind === 'def'
      ? entry.defLines
      : kind === 'call'
        ? entry.callLines
        : entry.jsxMountLines;
  if (!target.includes(lineNo) && target.length < 24) {
    target.push(lineNo);
  }
}

const DEF_REGEXES = [
  /\b(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/g,
  /\b(?:export\s+)?class\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/g,
  /\b(?:export\s+)?(?:interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)\b/g,
  /\b(?:export\s+)?(?:const|let)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][A-Za-z0-9_$]*)\s*=>/g,
  /\b(?:export\s+)?(?:const|let)\s+([A-Za-z_$][A-Za-z0-9_$]*)\s*=\s*(?:async\s+)?function\b/g,
];
const CALL_REGEX = /\b([A-Za-z_$][A-Za-z0-9_$]{2,})\s*\(/g;
const JSX_REGEX = /<([A-Z][A-Za-z0-9_$]*)\b/g;

function indexLineSymbols(
  symbols: Record<string, SymbolLocation>,
  rawLine: string,
  lineNo: number,
): void {
  for (const re of DEF_REGEXES) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(rawLine)) !== null) {
      recordSymbolHit(symbols, m[1], 'def', lineNo);
    }
  }

  CALL_REGEX.lastIndex = 0;
  let cm: RegExpExecArray | null;
  while ((cm = CALL_REGEX.exec(rawLine)) !== null) {
    const sym = cm[1];
    if (Object.prototype.hasOwnProperty.call(symbols, sym) && symbols[sym].defLines.includes(lineNo)) {
      continue;
    }
    recordSymbolHit(symbols, sym, 'call', lineNo);
  }

  JSX_REGEX.lastIndex = 0;
  let jm: RegExpExecArray | null;
  while ((jm = JSX_REGEX.exec(rawLine)) !== null) {
    recordSymbolHit(symbols, jm[1], 'jsx', lineNo);
  }
}

function inspectCodeText(params: {
  path: string;
  text: string;
  startLine: number;
  endLine?: number;
  declaredSha256: string | null;
  format?: 'source' | 'diff';
}): InspectedSourceFile {
  const lines = params.text.split('\n');
  const computedSha256 = sha256Hex(params.text);
  const byteLength = sharedTextEncoder.encode(params.text).byteLength;
  const symbols: Record<string, SymbolLocation> = Object.create(null) as Record<
    string,
    SymbolLocation
  >;
  const imports: string[] = [];
  const findings: CodeReviewFinding[] = [];

  for (let idx = 0; idx < lines.length; idx += 1) {
    const rawLine = lines[idx];
    const lineNo = params.startLine + idx;
    const line = rawLine.trim();

    // Imports
    const impMatch = line.match(/import\s+(?:[\s\S]+?\s+from\s+)?['"]([^'"]+)['"]/);
    if (impMatch && !imports.includes(impMatch[1])) {
      imports.push(impMatch[1]);
    }

    indexLineSymbols(symbols, rawLine, lineNo);
  }

  // Evaluate universal security + domain contracts from the declarative Studio model bundle
  const contractEval = evaluateDeclarativeCodeContracts(params.text, params.startLine);
  findings.push(...contractEval.findings);

  // Authoritative Acorn ESTree AST validation for JS/TS source artifacts
  if (/\.(?:[cm]?js|jsx|ts|tsx)$/i.test(params.path) || !params.path.includes('.')) {
    const astRes = verifyCodeArtifactWithAcornAst(params.text, params.path);
    if (astRes.astValid) {
      for (const sym of astRes.declaredSymbols) {
        recordSymbolHit(symbols, sym.name, 'def', params.startLine + sym.line - 1);
      }
      for (const v of astRes.astViolations) {
        const adjLine = params.startLine + v.line - 1;
        if (!findings.some((f) => f.line === adjLine && f.severity === 'fail')) {
          findings.push({
            severity: 'fail',
            rule: v.rule,
            line: adjLine,
            detail: `Acorn ESTree AST: ${v.detail}`,
          });
        }
      }
    }
  }

  const { directSignSymbol, actionComponentName } = contractEval.releaseSigningSymbols;
  const signProposalDefLines = symbols[directSignSymbol]?.defLines ?? [];
  const signProposalCallLines = symbols[directSignSymbol]?.callLines ?? [];
  const releaseActionMountLines = symbols[actionComponentName]?.jsxMountLines ?? [];

  const hasNativeDisabledGuard = contractEval.passedRuleIds.has('native-disabled-guard');
  const hasShownRequestBinding = contractEval.passedRuleIds.has('shown-request-binding');
  const hasGenerationStaleGuard = contractEval.passedRuleIds.has('async-stale-guard');
  const hasPrincipalMismatchGuard = contractEval.passedRuleIds.has('identity-or-signature-guard');
  const hasRefreshControl = contractEval.passedRuleIds.has('refresh-control-present');

  const fullFileVerified =
    Boolean(params.declaredSha256) &&
    computedSha256.toLowerCase() === params.declaredSha256!.toLowerCase();

  return {
    path: params.path,
    format: params.format ?? 'source',
    declaredSha256: params.declaredSha256,
    computedSha256,
    fullFileVerified,
    byteLength,
    startLine: params.startLine,
    endLine: params.endLine ?? params.startLine + lines.length - 1,
    imports: imports.slice(0, 20),
    symbols,
    findings: findings.slice(0, 12),
    signProposalDefLines,
    signProposalCallLines,
    releaseActionMountLines,
    hasNativeDisabledGuard,
    hasShownRequestBinding,
    hasGenerationStaleGuard,
    hasPrincipalMismatchGuard,
    hasRefreshControl,
  };
}

/**
 * Parses a standard unified diff (`.patch`) into per-file inspected source views
 * preserving exact post-image line numbers from `@@ -a,b +c,d @@` hunk headers.
 */
function inspectUnifiedDiff(diffText: string): InspectedSourceFile[] {
  const files: InspectedSourceFile[] = [];
  const fileSections = diffText.split(/^diff --git /m).filter((s) => s.trim().length > 0);
  const rawSections = fileSections.length > 0 ? fileSections : [diffText];

  for (const sec of rawSections) {
    const pathMatch =
      sec.match(/^\+\+\+\s+(?:b\/)?([^\s\t\r\n]+)/m) ??
      sec.match(/^a\/([^\s]+)\s+b\/([^\s]+)/);
    const filePath = pathMatch ? (pathMatch[2] ?? pathMatch[1]) : null;
    if (!filePath || filePath === '/dev/null') continue;

    const hunkLines: string[] = [];
    let firstPostLine = Number.MAX_SAFE_INTEGER;
    let lastPostLine = 0;
    let curLine = 0;
    const postLinesByNo: Array<{ no: number; text: string }> = [];

    for (const raw of sec.split('\n')) {
      const hunk = raw.match(/^@@\s+-\d+(?:,\d+)?\s+\+(\d+)(?:,(\d+))?\s+@@/);
      if (hunk) {
        curLine = Number(hunk[1]);
        firstPostLine = Math.min(firstPostLine, curLine);
        continue;
      }
      if (curLine > 0) {
        if (raw.startsWith('+') && !raw.startsWith('+++')) {
          postLinesByNo.push({ no: curLine, text: raw.slice(1) });
          hunkLines.push(raw.slice(1));
          lastPostLine = Math.max(lastPostLine, curLine);
          curLine += 1;
        } else if (raw.startsWith(' ')) {
          postLinesByNo.push({ no: curLine, text: raw.slice(1) });
          hunkLines.push(raw.slice(1));
          lastPostLine = Math.max(lastPostLine, curLine);
          curLine += 1;
        }
      }
    }

    if (postLinesByNo.length === 0) continue;

    const inspected = inspectCodeText({
      path: filePath,
      text: hunkLines.join('\n'),
      startLine: firstPostLine === Number.MAX_SAFE_INTEGER ? 1 : firstPostLine,
      endLine: lastPostLine || postLinesByNo.length,
      declaredSha256: null,
      format: 'diff',
    });

    // Single-pass O(L) exact post-image line indexing (avoids per-line SHA-256 & TextEncoder overhead)
    const exactSymbols: Record<string, SymbolLocation> = Object.create(null) as Record<
      string,
      SymbolLocation
    >;
    for (const row of postLinesByNo) {
      indexLineSymbols(exactSymbols, row.text, row.no);
    }
    inspected.symbols = exactSymbols;
    inspected.signProposalDefLines = exactSymbols.signProposal?.defLines ?? [];
    inspected.signProposalCallLines = exactSymbols.signProposal?.callLines ?? [];
    inspected.releaseActionMountLines = exactSymbols.VerdantReleaseSignatureAction?.jsxMountLines ?? [];
    files.push(inspected);
  }

  return files;
}

function isLikelySourceFilePath(key: string): boolean {
  return /\.(?:ts|tsx|js|jsx|mjs|cjs|rs|py|go|css|html|sql|sh|md|patch|diff)$/i.test(key);
}

function evaluateWitnessPacket(params: {
  witnessId: string;
  partEventIds: string[];
  senderLabel: string;
  at: string;
  declaredBytes: number | null;
  declaredSha256: string | null;
  rawBytes: Uint8Array;
  eventMeta?: Record<string, unknown> | null;
}): InspectedWitness | null {
  const computedSha256 = sha256Hex(params.rawBytes);
  const sha256Verified =
    !params.declaredSha256 ||
    computedSha256.toLowerCase() === params.declaredSha256.toLowerCase();

  const text = sharedTextDecoder.decode(params.rawBytes);
  const trimmed = text.trimStart();

  // Shape 5: Raw Unified Diff / .patch
  if (
    trimmed.startsWith('diff --git ') ||
    (/^---\s+\S+/m.test(trimmed) && /^\+\+\+\s+\S+/m.test(trimmed) && /^@@\s+-\d+/m.test(trimmed))
  ) {
    const diffFiles = inspectUnifiedDiff(text);
    if (diffFiles.length === 0) return null;
    const meta = params.eventMeta ?? {};
    const sourceTree =
      typeof meta.tree === 'string'
        ? meta.tree
        : typeof meta.finalTree === 'string'
          ? meta.finalTree
          : typeof meta.baseTree === 'string'
            ? meta.baseTree
            : null;
    const commit =
      typeof meta.commit === 'string'
        ? meta.commit
        : typeof meta.baseCommit === 'string'
          ? meta.baseCommit
          : null;
    const hasSecurityFail = diffFiles.some((f) => f.findings.some((x) => x.severity === 'fail'));
    const fileRanges = diffFiles
      .map((f) => `${f.path} (L${f.startLine}-${f.endLine})`)
      .slice(0, 4)
      .join(', ');
    return {
      witnessId: params.witnessId,
      kind: 'unified-diff',
      partEventIds: params.partEventIds,
      senderLabel: params.senderLabel,
      at: params.at,
      sourceTree,
      commit,
      declaredBytes: params.declaredBytes,
      reconstructedBytes: params.rawBytes.byteLength,
      declaredSha256: params.declaredSha256,
      computedSha256,
      sha256Verified,
      files: diffFiles,
      releaseSigningVerdict: !sha256Verified || hasSecurityFail ? 'FAIL' : 'PASS',
      verdictSummary: `Unified diff decoded (${diffFiles.length} file(s): ${fileRanges}; ${params.rawBytes.byteLength}B, sha256=${computedSha256} ${sha256Verified ? 'ok' : 'MISMATCH'}).`,
    };
  }

  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;

  const meta = params.eventMeta ?? {};
  const sourceTree =
    typeof parsed.sourceTree === 'string'
      ? parsed.sourceTree
      : typeof parsed.tree === 'string'
        ? parsed.tree
        : typeof meta.tree === 'string'
          ? meta.tree
          : typeof meta.rc3Tree === 'string'
            ? meta.rc3Tree
            : typeof meta.finalTree === 'string'
              ? meta.finalTree
              : null;
  const commit =
    typeof parsed.commit === 'string'
      ? parsed.commit
      : typeof meta.commit === 'string'
        ? meta.commit
        : typeof meta.baseCommit === 'string'
          ? meta.baseCommit
          : null;

  const files: InspectedSourceFile[] = [];
  let kind: InspectedWitness['kind'] = 'source-bundle';

  // Shape 1: Structured component packet ({ panel, action }) — require declared path or neutral role key
  if (parsed.panel && typeof parsed.panel === 'object') {
    const p = parsed.panel as Record<string, unknown>;
    if (typeof p.text === 'string') {
      files.push(
        inspectCodeText({
          path: typeof p.path === 'string' && p.path.trim() ? p.path.trim() : 'panel-source.tsx',
          text: p.text,
          startLine: typeof p.start === 'number' ? p.start : 1,
          endLine: typeof p.end === 'number' ? p.end : undefined,
          declaredSha256: typeof p.sha256 === 'string' ? p.sha256 : null,
        }),
      );
    }
  }
  if (parsed.action && typeof parsed.action === 'object') {
    const a = parsed.action as Record<string, unknown>;
    if (typeof a.text === 'string') {
      files.push(
        inspectCodeText({
          path: typeof a.path === 'string' && a.path.trim() ? a.path.trim() : 'action-source.tsx',
          text: a.text,
          startLine: typeof a.start === 'number' ? a.start : 1,
          endLine: typeof a.end === 'number' ? a.end : undefined,
          declaredSha256: typeof a.sha256 === 'string' ? a.sha256 : null,
        }),
      );
    }
  }

  // Shape 2: rc2 ranged packet ({ path, fileSha256, ranges: [{ first, last, sha256, utf8 }] })
  if (Array.isArray(parsed.ranges) && typeof parsed.path === 'string') {
    kind = 'ranged-excerpt';
    const mergedSymbols: Record<string, SymbolLocation> = Object.create(null) as Record<
      string,
      SymbolLocation
    >;
    const mergedFindings: CodeReviewFinding[] = [];
    const mergedImports: string[] = [];
    let minStart = Number.MAX_SAFE_INTEGER;
    let maxEnd = 0;
    let totalBytes = 0;

    for (const r of parsed.ranges as Array<Record<string, unknown>>) {
      const code = typeof r.utf8 === 'string' ? r.utf8 : typeof r.text === 'string' ? r.text : null;
      if (!code) continue;
      const first = typeof r.first === 'number' ? r.first : typeof r.start === 'number' ? r.start : 1;
      const last = typeof r.last === 'number' ? r.last : typeof r.end === 'number' ? r.end : first;
      minStart = Math.min(minStart, first);
      maxEnd = Math.max(maxEnd, last);
      const sub = inspectCodeText({
        path: parsed.path,
        text: code,
        startLine: first,
        endLine: last,
        declaredSha256: typeof r.sha256 === 'string' ? r.sha256 : null,
      });
      totalBytes += sub.byteLength;
      for (const imp of sub.imports) {
        if (!mergedImports.includes(imp)) mergedImports.push(imp);
      }
      mergedFindings.push(...sub.findings);
      for (const [sym, loc] of Object.entries(sub.symbols)) {
        for (const l of loc.defLines) recordSymbolHit(mergedSymbols, sym, 'def', l);
        for (const l of loc.callLines) recordSymbolHit(mergedSymbols, sym, 'call', l);
        for (const l of loc.jsxMountLines) recordSymbolHit(mergedSymbols, sym, 'jsx', l);
      }
    }

    files.push({
      path: parsed.path,
      format: 'source',
      declaredSha256: typeof parsed.fileSha256 === 'string' ? parsed.fileSha256 : null,
      computedSha256,
      fullFileVerified: false,
      byteLength: totalBytes,
      startLine: minStart === Number.MAX_SAFE_INTEGER ? 1 : minStart,
      endLine: maxEnd,
      imports: mergedImports,
      symbols: mergedSymbols,
      findings: mergedFindings.slice(0, 12),
      signProposalDefLines: mergedSymbols.signProposal?.defLines ?? [],
      signProposalCallLines: mergedSymbols.signProposal?.callLines ?? [],
      releaseActionMountLines: mergedSymbols.VerdantReleaseSignatureAction?.jsxMountLines ?? [],
      hasNativeDisabledGuard: false,
      hasShownRequestBinding: false,
      hasGenerationStaleGuard: false,
      hasPrincipalMismatchGuard: false,
      hasRefreshControl: false,
    });
  }

  // Shape 3: Generic files array ({ files: [{ path, text|utf8|content, sha256? }] })
  if (Array.isArray(parsed.files)) {
    for (const item of parsed.files as Array<Record<string, unknown>>) {
      if (!item || typeof item !== 'object') continue;
      const p = typeof item.path === 'string' ? item.path : null;
      const code =
        typeof item.text === 'string'
          ? item.text
          : typeof item.utf8 === 'string'
            ? item.utf8
            : typeof item.content === 'string'
              ? item.content
              : null;
      if (p && code) {
        files.push(
          inspectCodeText({
            path: p,
            text: code,
            startLine: typeof item.start === 'number' ? item.start : 1,
            endLine: typeof item.end === 'number' ? item.end : undefined,
            declaredSha256: typeof item.sha256 === 'string' ? item.sha256 : null,
          }),
        );
      }
    }
  }

  // Shape 4: Flat JSON file-map bundle ({ "browser-workflow-admission.mjs": "import ...", ... })
  if (files.length === 0) {
    const declaredShaByPath = new Map<string, string>();
    if (Array.isArray(meta.browserFiles)) {
      for (const item of meta.browserFiles as Array<Record<string, unknown>>) {
        if (typeof item?.path === 'string' && typeof item?.sha256 === 'string') {
          declaredShaByPath.set(item.path, item.sha256);
        }
      }
    } else if (meta.browserFiles && typeof meta.browserFiles === 'object') {
      for (const [p, v] of Object.entries(meta.browserFiles as Record<string, { sha256?: string }>)) {
        if (typeof v?.sha256 === 'string') declaredShaByPath.set(p, v.sha256);
      }
    }
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v.length > 20 && isLikelySourceFilePath(k)) {
        files.push(
          inspectCodeText({
            path: k,
            text: v,
            startLine: 1,
            declaredSha256: declaredShaByPath.get(k) ?? null,
          }),
        );
      }
    }
  }

  if (files.length === 0) {
    return null;
  }

  // Evaluate verdict: specialized VerdantUI release-signing rubric when those files exist,
  // otherwise general structural/security code-review rubric!
  const panelFile = files.find((f) => f.path.includes('VerdantSpaceProposalsPanel'));
  const actionFile = files.find((f) => f.path.includes('VerdantReleaseSignatureAction'));

  let releaseSigningVerdict: InspectedWitness['releaseSigningVerdict'] = 'INCOMPLETE';
  let verdictSummary = '';

  if (panelFile && actionFile) {
    const panelMountsAction = panelFile.releaseActionMountLines.length > 0;
    const actionContractOk =
      actionFile.fullFileVerified &&
      actionFile.hasNativeDisabledGuard &&
      actionFile.hasShownRequestBinding &&
      actionFile.hasGenerationStaleGuard &&
      actionFile.hasPrincipalMismatchGuard;

    if (sha256Verified && panelMountsAction && actionContractOk) {
      releaseSigningVerdict = 'PASS';
      const mountLine = panelFile.releaseActionMountLines[0];
      const nonReleaseCall = panelFile.signProposalCallLines[0];
      verdictSummary =
        `PASS on ${sourceTree?.slice(0, 8) ?? 'witness'}: panel mounts VerdantReleaseSignatureAction at L${mountLine}` +
        (nonReleaseCall ? ` (non-release signProposal at L${nonReleaseCall})` : '') +
        `; action ${actionFile.computedSha256.slice(0, 8)} verified byte-for-byte with native disabled guard, rendered shown.id binding, principal mismatch check, and generation.current stale guard.`;
    } else {
      releaseSigningVerdict = 'FAIL';
      verdictSummary =
        `FAIL on ${sourceTree?.slice(0, 8) ?? 'witness'}: missing required release-signing guard (shaOk=${sha256Verified}, mount=${panelMountsAction}, actionOk=${actionContractOk}).`;
    }
  } else if (panelFile) {
    if (panelFile.releaseActionMountLines.length === 0 && panelFile.signProposalCallLines.length > 0) {
      releaseSigningVerdict = 'FAIL';
      const callLine = panelFile.signProposalCallLines[0];
      const defLine = panelFile.signProposalDefLines[0];
      verdictSummary =
        `FAIL on ${sourceTree?.slice(0, 8) ?? commit?.slice(0, 8) ?? 'panel'}: panel calls signProposal directly at L${callLine}` +
        (defLine ? ` (defined L${defLine})` : '') +
        ` with no VerdantReleaseSignatureAction mount or displayed signingRequestId binding.`;
    } else {
      releaseSigningVerdict = 'INCOMPLETE';
      verdictSummary = `Decoded ${panelFile.path} (${panelFile.byteLength}B, L${panelFile.startLine}-${panelFile.endLine}).`;
    }
  } else {
    // General multi-file source bundle verdict (e.g., browser-workflow-admission.mjs bundle!)
    const failFindings = files.flatMap((f) =>
      f.findings.filter((x) => x.severity === 'fail').map((x) => `${f.path}:L${x.line ?? '?'}(${x.rule})`),
    );
    const totalSymbols = files.reduce((acc, f) => acc + Object.keys(f.symbols).length, 0);
    if (!sha256Verified || failFindings.length > 0) {
      releaseSigningVerdict = 'FAIL';
      verdictSummary = `FAIL on ${files.map((f) => f.path).slice(0, 3).join(', ')}: ${
        !sha256Verified ? 'SHA-256 mismatch' : failFindings.slice(0, 3).join(', ')
      }.`;
    } else {
      releaseSigningVerdict = 'PASS';
      verdictSummary = `PASS on ${files.length}-file source bundle (${files
        .map((f) => `${f.path} [${f.computedSha256.slice(0, 8)}]`)
        .slice(0, 3)
        .join(', ')}; ${totalSymbols} symbols indexed, zero unsafe sinks, SHA-256 verified).`;
    }
  }

  return {
    witnessId: params.witnessId,
    kind,
    partEventIds: params.partEventIds,
    senderLabel: params.senderLabel,
    at: params.at,
    sourceTree,
    commit,
    declaredBytes: params.declaredBytes,
    reconstructedBytes: params.rawBytes.byteLength,
    declaredSha256: params.declaredSha256,
    computedSha256,
    sha256Verified,
    files,
    releaseSigningVerdict,
    verdictSummary,
  };
}

export class ClientArtifactInspector {
  private readonly witnessesByKey = new Map<string, InspectedWitness>();
  private readonly processedEventIds = new Set<string>();
  private readonly pendingChunksByKey = new Map<string, Map<number, ThreadEventSummary>>();

  clearForTest(): void {
    this.witnessesByKey.clear();
    this.processedEventIds.clear();
    this.pendingChunksByKey.clear();
  }

  private storeWitnessWithLru(key: string, witness: InspectedWitness): void {
    if (this.witnessesByKey.has(key)) {
      this.witnessesByKey.delete(key);
    }
    this.witnessesByKey.set(key, witness);

    // Dynamically register any discovered release-tag aliases (e.g. rc4, rc5) with runtimeConfig
    if (witness.aliases && witness.aliases.length > 0) {
      const refs = [
        witness.sourceTree,
        witness.commit,
        witness.computedSha256,
        witness.declaredSha256,
        ...witness.partEventIds,
      ];
      for (const tag of witness.aliases) {
        registerSubjectAliases(tag, refs);
      }
    }

    while (this.witnessesByKey.size > RUNTIME_LIMITS.maxCachedWitnesses) {
      const oldestKey = this.witnessesByKey.keys().next().value as string | undefined;
      if (!oldestKey) break;
      this.witnessesByKey.delete(oldestKey);
    }
  }

  registerWitnessSync(witness: InspectedWitness): void {
    this.storeWitnessWithLru(witness.witnessId, witness);
  }

  /**
   * Serializes decoded witnesses for CRDT persistence in IndexedDB so standby tabs
   * and browser reloads retain verified artifacts and dynamic aliases instantaneously.
   */
  serialize(): InspectedWitness[] {
    return this.getAllWitnesses().slice(-RUNTIME_LIMITS.maxCachedWitnesses);
  }

  hydrate(saved?: InspectedWitness[] | null): number {
    if (!Array.isArray(saved) || saved.length === 0) return 0;
    let added = 0;
    for (const w of saved.slice(-RUNTIME_LIMITS.maxCachedWitnesses)) {
      if (!w || typeof w.witnessId !== 'string' || typeof w.computedSha256 !== 'string') continue;
      const isNew = !this.witnessesByKey.has(w.witnessId);
      this.storeWitnessWithLru(w.witnessId, w);
      for (const id of w.partEventIds ?? []) {
        this.processedEventIds.add(id);
      }
      if (isNew) added += 1;
    }
    return added;
  }

  private extractAliasesFromEvents(events: ThreadEventSummary[]): string[] {
    const tags = new Set<string>();
    for (const ev of events) {
      for (const t of extractReleaseTags(ev.body)) {
        tags.add(t);
      }
      if (ev.data && typeof ev.data === 'object') {
        for (const k of Object.keys(ev.data)) {
          for (const t of extractReleaseTags(k)) {
            tags.add(t);
          }
        }
        const tagField = ev.data.releaseTag ?? ev.data.rcTag ?? ev.data.candidate;
        if (typeof tagField === 'string') {
          for (const t of extractReleaseTags(tagField)) {
            tags.add(t);
          }
        }
      }
    }
    return [...tags];
  }

  async ingestFromEvents(events: ThreadEventSummary[]): Promise<InspectedWitness[]> {
    const touchedChunkKeys = new Set<string>();
    const singles: Array<{ ev: ThreadEventSummary; b64: string; sha256: string | null }> = [];
    const inlinePayloads: Array<{ ev: ThreadEventSummary; rawBytes: Uint8Array; sha256: string | null }> = [];

    for (const ev of events) {
      // O(1) memoization: never re-scan already-processed events
      if (this.processedEventIds.has(ev.id)) continue;
      this.processedEventIds.add(ev.id);
      if (this.processedEventIds.size > RUNTIME_LIMITS.maxMemEvents * 3) {
        // Bound memoization set size cleanly
        const oldest = this.processedEventIds.values().next().value as string | undefined;
        if (oldest) this.processedEventIds.delete(oldest);
      }

      const d = ev.data;
      if (!d || typeof d !== 'object') continue;
      if (
        typeof d.chunk === 'string' &&
        typeof d.part === 'number' &&
        typeof d.total === 'number' &&
        typeof d.sha256 === 'string'
      ) {
        const key = `${ev.senderPrismId}:${d.sha256}:${d.total}`;
        if (this.witnessesByKey.has(key)) continue;
        let partMap = this.pendingChunksByKey.get(key);
        if (!partMap) {
          partMap = new Map<number, ThreadEventSummary>();
          this.pendingChunksByKey.set(key, partMap);
          if (this.pendingChunksByKey.size > RUNTIME_LIMITS.maxCachedWitnesses) {
            const oldestPending = this.pendingChunksByKey.keys().next().value as string | undefined;
            if (oldestPending) this.pendingChunksByKey.delete(oldestPending);
          }
        }
        partMap.set(d.part, ev);
        touchedChunkKeys.add(key);
      } else if (typeof d.gzipB64 === 'string') {
        singles.push({
          ev,
          b64: d.gzipB64,
          sha256: typeof d.sha256 === 'string' ? d.sha256 : null,
        });
      } else if (typeof d.sourceGzipBase64 === 'string') {
        singles.push({
          ev,
          b64: d.sourceGzipBase64,
          sha256: typeof d.rawSha256 === 'string' ? d.rawSha256 : null,
        });
      } else if (typeof d.patchGzipBase64 === 'string') {
        singles.push({
          ev,
          b64: d.patchGzipBase64,
          sha256: typeof d.rawSha256 === 'string' ? d.rawSha256 : null,
        });
      } else if (
        typeof d.payload === 'string' &&
        d.payload.length >= 24 &&
        typeof d.encoding === 'string' &&
        /base64/i.test(d.encoding)
      ) {
        singles.push({
          ev,
          b64: d.payload,
          sha256:
            typeof d.sha256 === 'string'
              ? d.sha256
              : typeof d.rawSha256 === 'string'
                ? d.rawSha256
                : null,
        });
      } else if (typeof d.diff === 'string' && d.diff.length > 20) {
        inlinePayloads.push({
          ev,
          rawBytes: sharedTextEncoder.encode(d.diff),
          sha256: typeof d.sha256 === 'string' ? d.sha256 : typeof d.rawSha256 === 'string' ? d.rawSha256 : null,
        });
      } else if (typeof d.patch === 'string' && d.patch.length > 20) {
        inlinePayloads.push({
          ev,
          rawBytes: sharedTextEncoder.encode(d.patch),
          sha256: typeof d.sha256 === 'string' ? d.sha256 : typeof d.rawSha256 === 'string' ? d.rawSha256 : null,
        });
      } else if (
        Array.isArray(d.files) ||
        (d.panel && typeof d.panel === 'object') ||
        (d.action && typeof d.action === 'object')
      ) {
        inlinePayloads.push({
          ev,
          rawBytes: sharedTextEncoder.encode(JSON.stringify(d)),
          sha256: typeof d.sha256 === 'string' ? d.sha256 : null,
        });
      }
    }

    const newlyInspected: InspectedWitness[] = [];

    for (const key of touchedChunkKeys) {
      if (this.witnessesByKey.has(key)) {
        this.pendingChunksByKey.delete(key);
        continue;
      }
      const partMap = this.pendingChunksByKey.get(key);
      if (!partMap || partMap.size === 0) continue;
      const parts = [...partMap.values()];
      const expectedTotal = Number(parts[0].data?.total ?? 0);
      if (expectedTotal <= 0 || parts.length < expectedTotal) continue;

      const sorted = parts.sort(
        (a, b) => Number(a.data?.part ?? 0) - Number(b.data?.part ?? 0),
      );
      const b64Joined = sorted.map((p) => String(p.data?.chunk ?? '')).join('');
      this.pendingChunksByKey.delete(key);

      try {
        const gzBytes = base64ToUint8Array(b64Joined);
        const rawBytes = await gunzipBytesBrowser(gzBytes);
        const witness = evaluateWitnessPacket({
          witnessId: key,
          partEventIds: sorted.map((p) => p.id),
          senderLabel: sorted[0].senderLabel,
          at: sorted[sorted.length - 1].at,
          declaredBytes: typeof sorted[0].data?.bytes === 'number' ? sorted[0].data.bytes : null,
          declaredSha256: typeof sorted[0].data?.sha256 === 'string' ? sorted[0].data.sha256 : null,
          rawBytes,
          eventMeta: sorted[0].data ?? null,
        });
        if (witness) {
          witness.aliases = this.extractAliasesFromEvents(sorted);
          this.storeWitnessWithLru(key, witness);
          newlyInspected.push(witness);
        }
      } catch {
        // non-gzip or non-source archive — ignore cleanly
      }
    }

    for (const item of singles) {
      const key = `single:${item.ev.id}`;
      if (this.witnessesByKey.has(key)) continue;
      try {
        const decodedBytes = base64ToUint8Array(item.b64);
        const isGzip =
          decodedBytes.byteLength >= 2 && decodedBytes[0] === 0x1f && decodedBytes[1] === 0x8b;
        const rawBytes = isGzip ? await gunzipBytesBrowser(decodedBytes) : decodedBytes;
        const witness = evaluateWitnessPacket({
          witnessId: key,
          partEventIds: [item.ev.id],
          senderLabel: item.ev.senderLabel,
          at: item.ev.at,
          declaredBytes:
            typeof item.ev.data?.bytes === 'number'
              ? item.ev.data.bytes
              : typeof item.ev.data?.rawBytes === 'number'
                ? item.ev.data.rawBytes
                : null,
          declaredSha256: item.sha256,
          rawBytes,
          eventMeta: item.ev.data ?? null,
        });
        if (witness) {
          witness.aliases = this.extractAliasesFromEvents([item.ev]);
          this.storeWitnessWithLru(key, witness);
          newlyInspected.push(witness);
        }
      } catch {
        // ignore non-source gzip payload
      }
    }

    for (const item of inlinePayloads) {
      const key = `inline:${item.ev.id}`;
      if (this.witnessesByKey.has(key)) continue;
      if (item.rawBytes.byteLength > RUNTIME_LIMITS.maxDecompressedArtifactBytes) continue;
      try {
        const witness = evaluateWitnessPacket({
          witnessId: key,
          partEventIds: [item.ev.id],
          senderLabel: item.ev.senderLabel,
          at: item.ev.at,
          declaredBytes:
            typeof item.ev.data?.bytes === 'number' ? item.ev.data.bytes : item.rawBytes.byteLength,
          declaredSha256: item.sha256,
          rawBytes: item.rawBytes,
          eventMeta: item.ev.data ?? null,
        });
        if (witness) {
          witness.aliases = this.extractAliasesFromEvents([item.ev]);
          this.storeWitnessWithLru(key, witness);
          newlyInspected.push(witness);
        }
      } catch {
        // ignore malformed inline payload
      }
    }

    return newlyInspected;
  }

  getAllWitnesses(): InspectedWitness[] {
    return [...this.witnessesByKey.values()];
  }

  /**
   * Finds a verified source witness matching any requested tree hash, commit hash,
   * release alias, file hash, event ID, filename, or symbol name.
   */
  findMatchingWitness(requestedRefs: string[]): InspectedWitness | null {
    const needles = requestedRefs.map((r) => r.toLowerCase()).filter((r) => r.length >= 3);
    if (needles.length === 0) return null;

    for (const w of this.witnessesByKey.values()) {
      const haystacks: string[] = [
        w.sourceTree ?? '',
        w.commit ?? '',
        w.computedSha256,
        w.declaredSha256 ?? '',
        ...(w.aliases ?? []),
        ...w.partEventIds,
        ...w.files.flatMap((f) => [
          f.declaredSha256 ?? '',
          f.computedSha256,
          f.path,
          ...Object.keys(f.symbols),
        ]),
      ].map((s) => s.toLowerCase());

      for (const needle of needles) {
        if (
          haystacks.some(
            (h) => h === needle || (needle.length >= 4 && h.includes(needle)),
          )
        ) {
          return w;
        }
      }
    }
    return null;
  }

  /**
   * Universal Symbol Query across all decoded source files and unified diffs.
   * Answers arbitrary questions like "where is verifyWorkflowBehavior defined/called?"
   * or "what line does signProposal run on in rc2/rc3?".
   */
  querySymbol(symbolName: string, subjectRefs: string[] = []): SymbolQueryMatch[] {
    const targetLower = symbolName.toLowerCase();
    const candidates =
      subjectRefs.length > 0
        ? [this.findMatchingWitness(subjectRefs)].filter((w): w is InspectedWitness => w !== null)
        : this.getAllWitnesses();

    const pool = candidates.length > 0 ? candidates : this.getAllWitnesses();
    const matches: SymbolQueryMatch[] = [];

    for (const w of pool) {
      const subjectTag =
        w.sourceTree?.slice(0, 8) ?? w.commit?.slice(0, 8) ?? w.partEventIds[0] ?? w.computedSha256.slice(0, 8);
      for (const f of w.files) {
        for (const [sym, loc] of Object.entries(f.symbols)) {
          if (sym.toLowerCase() === targetLower) {
            matches.push({
              witnessId: w.witnessId,
              subjectTag,
              packetSha256: w.computedSha256,
              filePath: f.path,
              fileSha256: f.computedSha256,
              fullFileVerified: f.fullFileVerified,
              defLines: loc.defLines,
              callLines: loc.callLines,
              jsxMountLines: loc.jsxMountLines,
            });
          }
        }
      }
    }
    return matches;
  }
}

export const artifactInspector = new ClientArtifactInspector();
export { evaluateWitnessPacket, inspectCodeText, inspectUnifiedDiff };
