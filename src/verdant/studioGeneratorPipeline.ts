/**
 * Declarative Verdant Studio Generator Pipeline & FactGraph Evaluator
 *
 * Clean-room replacement for legacy hardcoded planners and regex switchboards.
 * Every inbound Verdant stream is routed into its isolated `ProjectStudioContext`
 * and processed through four deterministic, weight-synchronized stages:
 *   1. FactGraph Extraction (inline clauses + anaphora, JSON objects, markdown tables,
 *      signed `ev.data` payloads, and decoded `artifactInspector` witnesses)
 *   2. Weighted Cross-Classification (`wholeSpaceRewriter.classifyAspectsByWeights`)
 *   3. Registered Verdant Studio Generator Synthesis (with `Std`/`Req`/`Der` citations
 *      and strict closed-world vs open-world epistemic closure)
 *   4. 4-Facet Admission Gate (`wholeSpaceRewriter.evaluateAdmissionGate`)
 */

import type {
  DeploymentInfo,
  ProjectStudioContext,
  StudioCitationRef,
  ThreadEventSummary,
  VerdantTelemetrySummary,
} from '../types/container';
import { artifactInspector, type ClientArtifactInspector } from './artifactInspector';
import {
  verifyQuorumDeductionWithMiniSat,
  verifyThresholdConsistencyWithMiniSat,
} from './authoritativeValidators';
import { extractSubjectRefs } from './runtimeConfig';
import {
  wholeSpaceRewriter,
  type WeightedAspectMatch,
} from './wholeSpaceRewriter';

export interface FactNode {
  id: string;
  source: 'inline-primary' | 'store-direct' | 'secondary-summary';
  sourceEventId: string;
  threadId?: string;
  schema?: string;
  contexts: string[];
  threshold: number | null;
  rosterTotal: number | null;
  signers: string[];
  alreadySigned: string[];
  principals: string[];
  requiredFields: string[];
  status?: string;
  summary?: string;
  attributes: Record<string, string>;
  referencedIds: string[];
  rawText: string;
}

export interface FactGraph {
  epistemicMode: 'closed-world' | 'open-world';
  evidenceText: string;
  questionText: string;
  inlineFacts: FactNode[];
  storeFacts: FactNode[];
  targetContexts: string[];
  mentionedEventIds: string[];
  missingDirectIds: string[];
  directives: {
    stateStartTime: boolean;
    epistemicSplit: boolean;
    quoteEventIds: boolean;
    doNotGuess: boolean;
  };
}

export interface StudioGeneratorResult {
  generatorId: string;
  intent: string;
  epistemicMode: 'closed-world' | 'open-world';
  factsExtracted: number;
  aspectsActivated: string[];
  citations: StudioCitationRef[];
  replyBody: string;
  isAnalyticalMultiPart: boolean;
  awaitingWitness: boolean;
  missingSubjectRefs: string[];
  satCheck: {
    status: 'entailed' | 'unsat-conflict' | 'satisfiable' | 'not-applicable';
    solver: 'logic-solver/minisat';
    detail: string;
  };
  stageTimingsMs: {
    factExtractionMs: number;
    aspectRoutingMs: number;
    satVerificationMs: number;
    synthesisMs: number;
  };
}

function normalizeTerm(s: string): string {
  return s.toLowerCase().replace(/[`'"()[\]]/g, '').replace(/\s+/g, ' ').trim();
}

function uniqueStrings(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of list) {
    const clean = item.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

function formatUtcNow(): string {
  const iso = new Date().toISOString();
  const m = iso.match(/T(\d{2}:\d{2}:\d{2})/);
  return m ? `${m[1]}Z` : iso;
}

function splitEvidenceAndQuestion(rawText: string): { evidenceText: string; questionText: string } {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  const lower = normalized.toLowerCase();
  const markers = wholeSpaceRewriter.getClauseLexicon().questionBoundaryMarkers;

  let splitIdx = -1;
  for (const marker of markers) {
    const idx = lower.indexOf(marker.toLowerCase());
    if (idx > 15 && (splitIdx < 0 || idx < splitIdx)) {
      splitIdx = idx;
    }
  }

  // Fallback for numbered question list (`1) What...`, `1) Who...`)
  const numbered = /(?:\.\s+|\n)\s*1\)\s*(?:What|Who|How|Which|Is|Are|Does|Do|Can|Should)\b/i.exec(normalized);
  if (numbered && numbered.index > 15 && (splitIdx < 0 || numbered.index < splitIdx)) {
    splitIdx = numbered.index;
  }

  // Fallback for sentence-initial direct question (`... Alice already signed. How many more ...?`)
  const directQuestion =
    /(?:\.\s+|\n)\s*(?:How\s+many|Who\s+can|Who\s+must|What\s+threshold|Which\s+(?:stewards?|signers?|maintainers?))\b/i.exec(
      normalized,
    );
  if (directQuestion && directQuestion.index > 15 && (splitIdx < 0 || directQuestion.index < splitIdx)) {
    splitIdx = directQuestion.index + 1;
  }

  if (splitIdx > 15) {
    return {
      evidenceText: normalized.slice(0, splitIdx).trim(),
      questionText: normalized.slice(splitIdx).trim(),
    };
  }
  return { evidenceText: normalized, questionText: normalized };
}

function parseFactClause(
  id: string,
  clauseText: string,
  source: FactNode['source'],
  sourceEventId: string,
  prevContext: { lastSchema?: string; lastContexts?: string[] },
  threadId?: string,
): FactNode {
  const attributes: Record<string, string> = {};
  const contexts: string[] = [];
  const signers: string[] = [];
  const alreadySigned: string[] = [];
  const requiredFields: string[] = [];
  let schema: string | undefined;
  let threshold: number | null = null;
  let rosterTotal: number | null = null;
  let status: string | undefined;
  let summary: string | undefined;

  // 0. Parse embedded JSON object if present
  const jsonStart = clauseText.indexOf('{');
  const jsonEnd = clauseText.lastIndexOf('}');
  if (jsonStart >= 0 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(clauseText.slice(jsonStart, jsonEnd + 1)) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        if (typeof parsed.schema === 'string') {
          schema = parsed.schema.trim();
          attributes.schema = schema;
        }
        for (const k of ['context', 'scope'] as const) {
          if (typeof parsed[k] === 'string' && String(parsed[k]).trim()) contexts.push(String(parsed[k]).trim());
        }
        for (const k of ['contexts', 'scopes'] as const) {
          if (Array.isArray(parsed[k])) {
            for (const item of parsed[k] as unknown[]) {
              if (typeof item === 'string' && item.trim()) contexts.push(item.trim());
            }
          }
        }
        for (const k of ['threshold', 'quorum', 'minSignatures', 'minApprovals'] as const) {
          if (typeof parsed[k] === 'number' && Number.isFinite(parsed[k] as number)) {
            threshold = parsed[k] as number;
            attributes.threshold = String(threshold);
          }
        }
        for (const k of ['signers', 'stewards', 'approvers', 'maintainers'] as const) {
          if (Array.isArray(parsed[k])) {
            for (const item of parsed[k] as unknown[]) {
              if (typeof item === 'string' && item.trim()) signers.push(item.trim());
            }
          }
        }
        for (const k of ['grantedBy', 'signedBy', 'alreadySigned', 'approvedBy'] as const) {
          if (Array.isArray(parsed[k])) {
            for (const item of parsed[k] as unknown[]) {
              if (typeof item === 'string' && item.trim()) alreadySigned.push(item.trim());
            }
          }
        }
        for (const k of ['requiredFields', 'required_fields', 'fields'] as const) {
          if (Array.isArray(parsed[k])) {
            for (const item of parsed[k] as unknown[]) {
              if (typeof item === 'string' && item.trim()) requiredFields.push(item.trim());
            }
          }
        }
        if (typeof parsed.status === 'string') status = parsed.status.trim().toLowerCase();
        if (typeof parsed.summary === 'string') summary = parsed.summary.trim();
      }
    } catch {
      // Fall through to KV/clause parser
    }
  }

  // 1. Schema with anaphora (`same schema`)
  if (!schema) {
    const sm = clauseText.match(/\bschema\s*[:=]?\s*([a-z0-9._-]+\/[a-z0-9._-]+\/\d+|[a-z0-9._/-]{4,64})/i);
    if (sm) {
      schema = sm[1].replace(/[.,;]+$/, '');
      attributes.schema = schema;
    } else if (clauseText.toLowerCase().includes('same schema') && prevContext.lastSchema) {
      schema = prevContext.lastSchema;
      attributes.schema = schema;
    }
  }

  const lexicon = wholeSpaceRewriter.getClauseLexicon();
  const stopWords = new Set(lexicon.contextStopWords);
  const reqFieldKeySet = new Set(lexicon.requiredFieldKeys);

  // 2. Contexts / scopes (`contexts [a, b]`, `context <name>`, `<name> context`, or `same context`)
  if (contexts.length === 0) {
    const bracket = clauseText.match(/\b(?:contexts?|scopes?)\s*[:=]?\s*\[([^\]]+)\]/i);
    if (bracket) {
      for (const part of bracket[1].split(',')) {
        const clean = part.replace(/^['"\s]+|['"\s]+$/g, '').trim();
        if (clean) contexts.push(clean);
      }
    } else {
      const beforeCtx = clauseText.match(/\b([a-z0-9][a-z0-9_:-]{1,36})\s+(?:context|scope)\b/i);
      const afterCtx = clauseText.match(
        /\b(?:context|scope)\s*(?:is|of|:|=)?\s*['"]?([a-z0-9][a-z0-9_:\-./ ]{1,60}?)['"]?(?=\s*(?:,|;|\.|threshold|quorum|schema|signer|steward|status|has|is|$))/i,
      );
      if (beforeCtx && !stopWords.has(beforeCtx[1].trim().toLowerCase())) {
        contexts.push(beforeCtx[1].trim());
      } else if (afterCtx && !stopWords.has(afterCtx[1].trim().toLowerCase())) {
        contexts.push(afterCtx[1].trim());
      } else if (clauseText.toLowerCase().includes('same context') && prevContext.lastContexts?.length) {
        contexts.push(...prevContext.lastContexts);
      } else {
        const beforeThreshold = clauseText.match(
          /\b([a-z][a-z0-9_-]{2,36})\s+(?:stewardship\s+)?(?:threshold|quorum|policy)\b/i,
        );
        const nonContextModifiers = new Set([
          'effective',
          'steward',
          'stewardship',
          'policy',
          'record',
          'event',
          'current',
          'active',
          'minimum',
          'required',
          'quorum',
          'threshold',
          'conflicting',
          'contradictory',
        ]);
        if (
          beforeThreshold &&
          !stopWords.has(beforeThreshold[1].trim().toLowerCase()) &&
          !nonContextModifiers.has(beforeThreshold[1].trim().toLowerCase())
        ) {
          contexts.push(beforeThreshold[1].trim());
        }
      }
    }
  }
  if (contexts.length > 0) attributes.contexts = uniqueStrings(contexts).join(', ');

  // 3. Numeric threshold / quorum (including `N-of-M` and `N of M`)
  if (threshold === null) {
    const kOfN = clauseText.match(
      /\b(\d{1,3})[\s-]+of[\s-]+(\d{1,3})\s+(?:active\s+|authorized\s+|eligible\s+)?(?:signatures?|stewards?|signers?|maintainers?|approvers?)\b/i,
    );
    if (kOfN) {
      const k = Number(kOfN[1]);
      const n = Number(kOfN[2]);
      if (Number.isFinite(k) && k >= 0) {
        threshold = k;
        attributes.threshold = String(k);
      }
      if (Number.isFinite(n) && n >= k) {
        rosterTotal = n;
        attributes.rosterTotal = String(n);
      }
    } else {
      const tm =
        clauseText.match(/\b(?:effective\s+)?(?:threshold|quorum|min(?:imum)?\s+(?:signatures?|approvals?|stewards?))\s*(?:is|of|:|=)?\s*(\d{1,3})\b/i) ??
        clauseText.match(/\brequires?\s+(\d{1,3})\s+(?:active\s+|authorized\s+|eligible\s+)?(?:steward\s+|maintainer\s+)?(?:signatures?|approvals?)\b/i);
      if (tm) {
        const n = Number(tm[1]);
        if (Number.isFinite(n) && n >= 0) {
          threshold = n;
          attributes.threshold = String(n);
        }
      }
    }
  }

  // 4. Principals (`prism:...`), eligible signer rosters, and already-signed actors (kept strictly separate)
  const principals = uniqueStrings(clauseText.match(/\bprism:[a-z0-9_-]{4,64}\b/gi) ?? []);
  if (signers.length === 0) {
    // 4a. Parenthetical roster: `active stewards (Alice, Bob, Carol)`
    for (const pm of clauseText.matchAll(
      /\b(?:active\s+|authorized\s+|eligible\s+)?(?:stewards?|signers?|maintainers?|approvers?)\s*\(([^)]{2,160})\)/gi,
    )) {
      for (const part of pm[1].split(/,| and /i)) {
        const clean = part.replace(/^[\[\]'"\s]+|[\[\]'"\s]+$/g, '').trim();
        if (clean.length >= 2 && clean.length <= 64) signers.push(clean);
      }
    }
    // 4b. Colon / copula roster: `active stewards: Alice, Bob, Carol` (excluding `signed by`)
    for (const sm of clauseText.matchAll(
      /\b(?:active\s+|authorized\s+|eligible\s+)?(?:signers?|stewards?|maintainers?|approvers?)\s*(?:[:=]|\bare\b|\bis\b)\s*([^.;\n]{2,160})/gi,
    )) {
      const bounded = sm[1]
        .split(/,?\s*(?:required\s+fields?|fields?\s*required|threshold|quorum|schema|contexts?|scopes?|status|(?:co-)?signed\s+by)\s*(?:[:=]|\bis\b|\bare\b)/i)[0]
        .trim();
      for (const part of bounded.split(/,| and /i)) {
        const clean = part.replace(/^[\[\]'"\s]+|[\[\]'"\s]+$/g, '').trim();
        if (clean.length >= 2 && clean.length <= 64) signers.push(clean);
      }
    }
  }

  // 4c. Already-signed actors: `signed by: Alice`, `co-signed by Bob`, `Alice already signed`, `Alice has signed`
  for (const sb of clauseText.matchAll(
    /\b(?:already\s+)?(?:co-)?(?:signed|approved)\s+by\s*(?:[:=]|\bis\b|\bare\b)?\s*([^.;\n]{2,140})/gi,
  )) {
    const bounded = sb[1]
      .split(/,?\s*(?:required\s+fields?|threshold|quorum|schema|contexts?|scopes?|status|to\s+co-?sign)\b/i)[0]
      .trim();
    for (const part of bounded.split(/,| and /i)) {
      const clean = part.replace(/^[\[\]'"\s]+|[\[\]'"\s]+$/g, '').trim();
      if (clean.length >= 2 && clean.length <= 64) alreadySigned.push(clean);
    }
  }
  for (const as of clauseText.matchAll(
    /\b([A-Z][a-z0-9_-]{1,31}(?:\s+and\s+[A-Z][a-z0-9_-]{1,31})?)\s+(?:has\s+|have\s+)?(?:already\s+)?(?:co-)?signed\b/g,
  )) {
    for (const part of as[1].split(/\s+and\s+/i)) {
      const clean = part.trim();
      if (clean.length >= 2 && clean.length <= 64) alreadySigned.push(clean);
    }
  }

  // 5. Required fields
  if (requiredFields.length === 0) {
    const fb = clauseText.match(/\b(?:required\s+fields?|must\s+carry|fields?\s*required)\s*[:=]?\s*([^.\n]{4,240})/i);
    if (fb) {
      for (const f of fb[1].split(/,|;| and /i)) {
        const clean = f.replace(/^[\[\]'"`\s]+|[\[\]'"`\s]+$/g, '').trim();
        if (clean.length >= 2 && clean.length <= 64) requiredFields.push(clean);
      }
    }
    for (const eq of clauseText.matchAll(/\b([a-z][a-zA-Z0-9_-]{2,28})\s*=\s*([^,;)\n]{2,80})/g)) {
      const key = eq[1].trim();
      const val = eq[2].trim();
      attributes[key] = val;
      if (reqFieldKeySet.has(key.toLowerCase())) {
        requiredFields.push(`${key}=${val}`);
      }
    }
  }

  if (!summary) {
    const qm = clauseText.match(/['"]([^'"]{6,160})['"]/);
    if (qm) summary = qm[1].trim();
  }
  if (!status) {
    const stm = clauseText.match(/\bstatus\s*[:=]?\s*([a-z0-9_-]{2,32})/i);
    if (stm) status = stm[1].toLowerCase();
    else if (clauseText.toLowerCase().includes('undeclared')) status = 'undeclared';
  }

  const referencedIds = uniqueStrings([
    ...(clauseText.match(/\b(?:evt|env)-[a-f0-9]{8,16}\b/gi) ?? []),
    ...(clauseText.match(/\bsp-[a-z0-9-]{4,48}\b/gi) ?? []),
  ]);

  return {
    id,
    source,
    sourceEventId,
    threadId,
    schema,
    contexts: uniqueStrings(contexts),
    threshold,
    rosterTotal,
    signers: uniqueStrings(signers),
    alreadySigned: uniqueStrings(alreadySigned),
    principals,
    requiredFields: uniqueStrings(requiredFields),
    status,
    summary,
    attributes,
    referencedIds,
    rawText: clauseText.trim(),
  };
}

function parseMarkdownTableFacts(
  text: string,
  sourceEventId: string,
  source: 'inline-primary' | 'secondary-summary',
  threadId?: string,
): FactNode[] {
  if (!text.includes('|')) return [];
  const normalized = text.replace(/\|\|/g, '|\n|');
  const lines: string[] = [];
  for (const rawLine of normalized.split('\n')) {
    const first = rawLine.indexOf('|');
    const last = rawLine.lastIndexOf('|');
    if (first >= 0 && last > first + 2) {
      const candidate = rawLine.slice(first, last + 1).trim();
      if (candidate.split('|').length >= 4) lines.push(candidate);
    }
  }
  if (lines.length < 3) return [];

  const splitCells = (line: string): string[] => line.slice(1, -1).split('|').map((c) => c.trim());
  const rows: FactNode[] = [];

  for (let i = 0; i < lines.length - 2; i += 1) {
    const sep = splitCells(lines[i + 1]);
    if (sep.length < 2 || !sep.every((c) => /^:?-{2,}:?$/.test(c))) continue;
    const headers = splitCells(lines[i]);
    let rowIdx = i + 2;
    while (rowIdx < lines.length) {
      const cells = splitCells(lines[rowIdx]);
      if (cells.length !== headers.length) break;
      const attrs: Record<string, string> = {};
      const contexts: string[] = [];
      let threshold: number | null = null;
      let status: string | undefined;
      const referencedIds: string[] = [];
      let rowRecordId: string | null = null;

      for (let c = 0; c < headers.length; c += 1) {
        const h = headers[c];
        const v = cells[c];
        attrs[h] = v;
        const hl = h.toLowerCase();
        if (c === 0 || hl.includes('context') || hl.includes('scope') || hl.includes('subject')) {
          if (v && v !== '—' && v !== '-') contexts.push(v);
        }
        if (hl.includes('threshold') || hl.includes('quorum')) {
          const nm = v.match(/^(\d{1,3})\b/);
          if (nm) threshold = Number(nm[1]);
          else if (/undeclared|none|n\/a/i.test(v)) status = 'undeclared';
        }
        const evIds = v.match(/\b(?:evt|env)-[a-f0-9]{8,16}\b/gi) ?? [];
        referencedIds.push(...evIds);
        if ((hl.includes('source') || hl.includes('event') || hl.includes('record') || hl === 'id') && evIds.length === 1) {
          rowRecordId = evIds[0];
        }
      }

      const rowKey = contexts[0] ?? `row-${rowIdx}`;
      rows.push({
        id:
          rowRecordId ??
          (source === 'inline-primary' && referencedIds.length === 1
            ? referencedIds[0]
            : `tbl:${sourceEventId}:${rowKey.slice(0, 32)}`),
        source,
        sourceEventId,
        threadId,
        contexts: uniqueStrings(contexts),
        threshold,
        rosterTotal: null,
        signers: [],
        alreadySigned: [],
        principals: uniqueStrings(lines[rowIdx].match(/\bprism:[a-z0-9_-]{4,64}\b/gi) ?? []),
        requiredFields: [],
        status,
        summary: headers.map((h, idx) => `${h}=${cells[idx]}`).join('; '),
        attributes: attrs,
        referencedIds: uniqueStrings(referencedIds),
        rawText: lines[rowIdx],
      });
      rowIdx += 1;
    }
    i = rowIdx - 1;
  }

  return rows;
}

function extractInlineFacts(evidenceText: string, sourceEventId: string): FactNode[] {
  const facts: FactNode[] = [];
  const state: { lastSchema?: string; lastContexts?: string[] } = {};

  const anchorRe = /\b((?:evt|env)-[a-f0-9]{8,16}|sp-[a-z0-9-]{4,48})\s*\)?\s*:\s*/gi;
  const anchors: Array<{ id: string; start: number; bodyStart: number }> = [];
  let m: RegExpExecArray | null;
  while ((m = anchorRe.exec(evidenceText)) !== null) {
    anchors.push({ id: m[1], start: m.index, bodyStart: m.index + m[0].length });
  }

  for (let i = 0; i < anchors.length; i += 1) {
    const cur = anchors[i];
    const next = anchors[i + 1];
    let slice = evidenceText.slice(cur.bodyStart, next ? next.start : evidenceText.length).trim();
    // Trim any trailing label leading into the next parenthesized anchor (e.g. "Record B (")
    slice = slice.replace(/\b(?:Record|Event|Source|Item|Entry)\s+[A-Z0-9]+\s*\($/i, '').trim();
    const qStop = slice.search(/\b(?:Question|Reply\s+with|Answer\s+from|Tasks?)\b|(?:\.\s+|\n)\s*1\)\s*(?:What|Who|How|Which)\b/i);
    if (qStop > 0) slice = slice.slice(0, qStop).trim();
    const node = parseFactClause(cur.id, slice, 'inline-primary', sourceEventId, state);
    if (node.schema) state.lastSchema = node.schema;
    if (node.contexts.length > 0) state.lastContexts = node.contexts;
    facts.push(node);
  }

  facts.push(...parseMarkdownTableFacts(evidenceText, sourceEventId, 'inline-primary'));

  // General prose rule fallback: if no explicit `evt-`/`env-`/`sp-` anchors or markdown tables were found,
  // parse the bounded evidence text directly so inline quoted rules and status statements enter the FactGraph.
  if (facts.length === 0 && evidenceText.trim().length > 0) {
    const proseNode = parseFactClause('inline-rule', evidenceText, 'inline-primary', sourceEventId, state);
    if (
      proseNode.threshold !== null ||
      proseNode.signers.length > 0 ||
      proseNode.alreadySigned.length > 0 ||
      proseNode.requiredFields.length > 0 ||
      Boolean(proseNode.schema)
    ) {
      facts.push(proseNode);
    }
  }
  return facts;
}

function extractStoreFacts(events: readonly ThreadEventSummary[], excludeEventId: string): FactNode[] {
  const facts: FactNode[] = [];
  const excluded = excludeEventId.toLowerCase();

  for (const ev of events) {
    if (ev.isSelf || ev.id.toLowerCase() === excluded) continue;

    if (ev.body.includes('|')) {
      facts.push(...parseMarkdownTableFacts(ev.body, ev.id, 'secondary-summary', ev.threadId));
    }

    const d = ev.data;
    if (d && typeof d === 'object') {
      const contexts: string[] = [];
      if (typeof d.context === 'string') contexts.push(d.context);
      if (Array.isArray(d.contexts)) {
        for (const c of d.contexts) if (typeof c === 'string') contexts.push(c);
      }
      const threshold =
        typeof d.threshold === 'number' ? d.threshold : typeof d.quorum === 'number' ? d.quorum : null;
      const schema = typeof d.schema === 'string' ? d.schema : ev.schema ?? undefined;
      const dataSigners: string[] = [];
      for (const k of ['signers', 'stewards', 'approvers', 'maintainers'] as const) {
        const val = d[k];
        if (Array.isArray(val)) {
          for (const item of val) if (typeof item === 'string' && item.trim()) dataSigners.push(item.trim());
        }
      }
      const dataAlreadySigned: string[] = [];
      for (const k of ['grantedBy', 'signedBy', 'alreadySigned', 'approvedBy'] as const) {
        const val = d[k];
        if (Array.isArray(val)) {
          for (const item of val) if (typeof item === 'string' && item.trim()) dataAlreadySigned.push(item.trim());
        }
      }
      if (
        contexts.length > 0 ||
        threshold !== null ||
        dataSigners.length > 0 ||
        dataAlreadySigned.length > 0 ||
        (schema && schema !== 'verdant/encrypted-chat/1')
      ) {
        facts.push({
          id: ev.id,
          source: 'store-direct',
          sourceEventId: ev.id,
          threadId: ev.threadId,
          schema,
          contexts: uniqueStrings(contexts),
          threshold,
          rosterTotal: null,
          signers: uniqueStrings(dataSigners),
          alreadySigned: uniqueStrings(dataAlreadySigned),
          principals: uniqueStrings([
            ev.senderPrismId,
            ...dataSigners,
            ...dataAlreadySigned,
            ...(ev.body.match(/\bprism:[a-z0-9_-]{4,64}\b/gi) ?? []),
          ]),
          requiredFields: [],
          summary: ev.body.slice(0, 220),
          attributes: {},
          referencedIds: uniqueStrings(ev.body.match(/\b(?:evt|env)-[a-f0-9]{8,16}\b/gi) ?? []),
          rawText: ev.body,
        });
      }
    }

    const lower = ev.body.toLowerCase();
    if (
      lower.includes('threshold ') ||
      lower.includes('must carry') ||
      lower.includes('required fields') ||
      lower.includes('subject=') ||
      lower.includes('schema ') ||
      lower.includes('signed')
    ) {
      const parsed = parseFactClause(ev.id, ev.body, 'store-direct', ev.id, {}, ev.threadId);
      if (
        parsed.threshold !== null ||
        parsed.requiredFields.length > 0 ||
        parsed.contexts.length > 0 ||
        parsed.signers.length > 0 ||
        parsed.alreadySigned.length > 0
      ) {
        facts.push(parsed);
      }
    }
  }

  return facts;
}

function extractTargetContexts(questionText: string, facts: readonly FactNode[]): string[] {
  const stopWords = new Set(wholeSpaceRewriter.getClauseLexicon().contextStopWords);
  const targets: string[] = [];
  for (const m of questionText.matchAll(/\b(?:for|in|on)\s+the\s+([a-z0-9][a-z0-9_:-]{1,36})\s+(?:context|scope)\b/gi)) {
    const c = m[1].trim();
    if (!stopWords.has(c.toLowerCase())) targets.push(c);
  }
  for (const m of questionText.matchAll(/\bthe\s+([a-z0-9][a-z0-9_:-]{1,36})\s+(?:steward\s+grant|threshold|quorum|bootstrap)\b/gi)) {
    const c = m[1].trim();
    if (!stopWords.has(c.toLowerCase())) targets.push(c);
  }
  const qLower = questionText.toLowerCase();
  for (const ctx of uniqueStrings(facts.flatMap((f) => f.contexts))) {
    const cl = ctx.toLowerCase();
    if (cl.length >= 3 && new RegExp(`\\b${cl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(qLower)) {
      targets.push(ctx);
    }
  }
  return uniqueStrings(targets);
}

function factMatchesTarget(fact: FactNode, targets: readonly string[]): boolean {
  if (targets.length === 0) return true;
  const normTargets = targets.map(normalizeTerm);
  return fact.contexts.some((c) => {
    const nc = normalizeTerm(c);
    return normTargets.some((t) => nc === t || nc.startsWith(`${t} `) || nc.endsWith(` ${t}`));
  });
}

export function buildFactGraph(
  triggerText: string,
  primaryEventId: string,
  allEvents: readonly ThreadEventSummary[],
): FactGraph {
  const { evidenceText, questionText } = splitEvidenceAndQuestion(triggerText);
  const inlineFacts = extractInlineFacts(evidenceText, primaryEventId);
  const storeFacts = extractStoreFacts(allEvents, primaryEventId);
  const detected = wholeSpaceRewriter.detectEpistemicDirectives(triggerText);

  const isClosedWorld = detected.closedWorldCue && inlineFacts.length > 0;
  const epistemicMode: FactGraph['epistemicMode'] = isClosedWorld ? 'closed-world' : 'open-world';
  const activeFacts = epistemicMode === 'closed-world' ? inlineFacts : [...inlineFacts, ...storeFacts];

  const mentionedEventIds = uniqueStrings(
    (triggerText.match(/\bevt-[a-f0-9]{8,16}\b/gi) ?? []).filter(
      (id) => id.toLowerCase() !== primaryEventId.toLowerCase(),
    ),
  );
  const inlineIds = new Set(inlineFacts.map((f) => f.id.toLowerCase()));
  const heldDirectIds = new Set(allEvents.map((e) => e.id.toLowerCase()));
  const missingDirectIds = mentionedEventIds.filter(
    (id) => !inlineIds.has(id.toLowerCase()) && !heldDirectIds.has(id.toLowerCase()),
  );

  return {
    epistemicMode,
    evidenceText,
    questionText,
    inlineFacts,
    storeFacts,
    targetContexts: extractTargetContexts(questionText, activeFacts),
    mentionedEventIds,
    missingDirectIds,
    directives: {
      stateStartTime: detected.stateStartTime,
      epistemicSplit: detected.epistemicSplit,
      quoteEventIds: detected.quoteEventIds,
      doNotGuess: detected.doNotGuess,
    },
  };
}

// ============================================================================
// Main Verdant Studio Generator Pipeline Execution
// ============================================================================

export function runStudioGeneratorPipeline(params: {
  projectContext: ProjectStudioContext;
  triggerText: string;
  primaryEventId: string;
  senderLabel: string;
  allEvents: readonly ThreadEventSummary[];
  telemetry: VerdantTelemetrySummary;
  deployment: DeploymentInfo;
  inspector?: ClientArtifactInspector;
}): StudioGeneratorResult {
  const startedUtc = formatUtcNow();
  const t0 = performance.now();
  const graph = buildFactGraph(params.triggerText, params.primaryEventId, params.allEvents);
  const t1 = performance.now();
  const inlineSchemas = uniqueStrings(
    graph.inlineFacts.map((f) => f.schema).filter((s): s is string => Boolean(s)),
  );
  const aspects = wholeSpaceRewriter.classifyAspectsByWeights(
    `${graph.questionText}\n${params.triggerText}`,
    inlineSchemas,
  );
  const t2 = performance.now();
  const baseTimings = {
    factExtractionMs: Math.max(0.1, Math.round((t1 - t0) * 10) / 10),
    aspectRoutingMs: Math.max(0.1, Math.round((t2 - t1) * 10) / 10),
  };
  const noSatCheck: StudioGeneratorResult['satCheck'] = {
    status: 'not-applicable',
    solver: 'logic-solver/minisat',
    detail: 'Non-formal coordination path (no propositional/cardinality constraint present)',
  };
  const aspectSet = new Set(aspects.map((a) => a.aspect));
  const citations: StudioCitationRef[] = [
    ...aspects.map((a) => a.citation),
    { kind: 'req', id: 'REQ-PRISM-GENERATION', detail: params.projectContext.projectId },
  ];

  const hasFormalEvidenceSignal =
    graph.epistemicMode === 'closed-world' ||
    graph.inlineFacts.length > 0 ||
    aspectSet.has('quantity-threshold') ||
    aspectSet.has('signer-actor-set') ||
    aspectSet.has('rule-transition') ||
    aspectSet.has('required-fields') ||
    aspectSet.has('contradiction-audit') ||
    aspectSet.has('epistemic-boundary');

  // 1. Formal Evidence & Epistemic Reasoning Generator (`gen-evidence-formal`)
  if (hasFormalEvidenceSignal) {
    return runFormalEvidenceGenerator({
      graph,
      aspects,
      citations,
      startedUtc,
      triggerText: params.triggerText,
      allEvents: params.allEvents,
      baseTimings,
    });
  }

  // 2. Signed Artifact / Patch Witness Generator (`gen-artifact-witness`)
  if (aspectSet.has('artifact-review') || aspectSet.has('symbol-lookup')) {
    return runArtifactWitnessGenerator({
      triggerText: params.triggerText,
      primaryEventId: params.primaryEventId,
      aspects,
      citations,
      startedUtc,
      stateStartTime: graph.directives.stateStartTime,
      inspector: params.inspector,
      baseTimings,
    });
  }

  // 3. Workload Coordination Generator (`gen-workload-coordinator`)
  if (aspectSet.has('task-commitment')) {
    const taskMatch = params.triggerText.match(
      /\btake\s+(?:the\s+)?([^.,;\n]{6,120}?)(?:\s+for\s+review|\s+and\s+tell|\s*[.,;]|$)/i,
    );
    const assignedTask = taskMatch ? taskMatch[1].trim() : 'the assigned drafting/review item';
    const boundaries = wholeSpaceRewriter.getActiveSpace().bundle.verdantUiModel.helperRoleBoundaries;
    const prefix = graph.directives.stateStartTime ? `Started ${startedUtc}. ` : '';
    const replyBody = `${prefix}Claimed in ${params.projectContext.name} Studio context: ${assignedTask} (started ${startedUtc}). Also able to take: ${boundaries.canDo.slice(0, 3).join('; ')} (cannot perform: ${boundaries.cannotDo.slice(0, 2).join('; ')}).`;
    return {
      generatorId: 'gen-workload-coordinator',
      intent: 'task-commitment',
      epistemicMode: 'open-world',
      factsExtracted: graph.storeFacts.length,
      aspectsActivated: [...aspectSet],
      citations,
      replyBody,
      isAnalyticalMultiPart: false,
      awaitingWitness: false,
      missingSubjectRefs: [],
      satCheck: noSatCheck,
      stageTimingsMs: {
        ...baseTimings,
        satVerificationMs: 0,
        synthesisMs: Math.max(0.1, Math.round((performance.now() - t2) * 10) / 10),
      },
    };
  }

  // 4. Verdant Studio Conformance & Ratchet Generator (`gen-studio-conformance`)
  if (aspectSet.has('studio-conformance') || aspectSet.has('proposal-governance')) {
    const ws = wholeSpaceRewriter.getStatus();
    const ctx = params.projectContext;
    const replyBody = `${ctx.name} Studio context (${ctx.lodLabel}, ${ctx.routedStandards.length} routed / ${ctx.excludedStandards.length} excluded standards): weights ${ws.weightsSha256.slice(0, 12)} (gen ${ws.contextGeneration}), ES256 qualification ${ws.qualificationState} (${ws.passedCases}/${ws.totalCases}), planted-defect ratchet ${ws.ratchetPassed}/${ws.ratchetTotal} caught, ${ctx.foldedStewardship.length} stewardship context(s), ${ctx.foldedProposals.length} Space proposal(s).`;
    return {
      generatorId: aspectSet.has('proposal-governance') ? 'gen-space-governance' : 'gen-studio-conformance',
      intent: aspectSet.has('proposal-governance') ? 'space-governance' : 'studio-conformance',
      epistemicMode: 'open-world',
      factsExtracted: ctx.foldedStewardship.length + ctx.foldedProposals.length,
      aspectsActivated: [...aspectSet],
      citations: [...citations, { kind: 'req', id: 'REQ-D7' }],
      replyBody,
      isAnalyticalMultiPart: false,
      awaitingWitness: false,
      missingSubjectRefs: [],
      satCheck: noSatCheck,
      stageTimingsMs: {
        ...baseTimings,
        satVerificationMs: 0,
        synthesisMs: Math.max(0.1, Math.round((performance.now() - t2) * 10) / 10),
      },
    };
  }

  // 5. Default Stream Telemetry & Project Status Coordination Generator
  const ws = wholeSpaceRewriter.getStatus();
  const replyBody = `${params.projectContext.name} Studio context online (gen ${ws.contextGeneration}, weights ${ws.weightsSha256.slice(0, 10)}, ratchet ${ws.ratchetPassed}/${ws.ratchetTotal}, IPNS head seq ${params.telemetry.ipnsHeadSeq}, ${params.telemetry.pushBoundPeers.length} peer(s)). Send signed source/diff packets or inline records for verification.`;
  return {
    generatorId: 'gen-workload-coordinator',
    intent: 'stream-telemetry',
    epistemicMode: 'open-world',
    factsExtracted: graph.storeFacts.length,
    aspectsActivated: [...aspectSet],
    citations,
    replyBody,
    isAnalyticalMultiPart: false,
    awaitingWitness: false,
    missingSubjectRefs: [],
    satCheck: noSatCheck,
    stageTimingsMs: {
      ...baseTimings,
      satVerificationMs: 0,
      synthesisMs: Math.max(0.1, Math.round((performance.now() - t2) * 10) / 10),
    },
  };
}

function runFormalEvidenceGenerator(params: {
  graph: FactGraph;
  aspects: WeightedAspectMatch[];
  citations: StudioCitationRef[];
  startedUtc: string;
  triggerText: string;
  allEvents: readonly ThreadEventSummary[];
  baseTimings: { factExtractionMs: number; aspectRoutingMs: number };
}): StudioGeneratorResult {
  const synthStart = performance.now();
  const { graph, aspects, citations, startedUtc, triggerText, allEvents, baseTimings } = params;
  const aspectSet = new Set(aspects.map((a) => a.aspect));
  const candidatePool =
    graph.epistemicMode === 'closed-world'
      ? graph.inlineFacts
      : [...graph.inlineFacts, ...graph.storeFacts];

  const targetCtxLabel = graph.targetContexts[0] ?? null;
  const inScope = candidatePool.filter((f) => factMatchesTarget(f, graph.targetContexts));
  const outOfScopeInline = graph.inlineFacts.filter(
    (f) => f.contexts.length > 0 && !factMatchesTarget(f, graph.targetContexts),
  );
  const inlineIds = graph.inlineFacts.map((f) => f.id);
  const primaryInScope = inScope.filter((f) => f.source !== 'secondary-summary');
  const secondaryInScope = inScope.filter((f) => f.source === 'secondary-summary');

  const thresholdFacts = [...primaryInScope, ...secondaryInScope].filter((f) => f.threshold !== null);
  const bootstrapFacts = primaryInScope.filter(
    (f) => f.schema?.includes('bootstrap') || (f.summary ?? f.rawText).toLowerCase().includes('bootstrap'),
  );
  const distinctThresholds = uniqueStrings(thresholdFacts.map((f) => String(f.threshold)));
  const roleLabel = triggerText.toLowerCase().includes('steward') ? 'steward ' : '';

  const sections: string[] = [];
  const established: string[] = [];
  const notEstablished: string[] = [];

  if (graph.directives.stateStartTime) {
    sections.push(`Started ${startedUtc}.`);
  }

  // 1. Threshold / Quorum
  if (aspectSet.has('quantity-threshold') || (graph.inlineFacts.length > 0 && thresholdFacts.length > 0)) {
    const scopeTag = targetCtxLabel ? `'${targetCtxLabel}'` : 'the target scope';
    if (thresholdFacts.length > 0) {
      const primary = thresholdFacts[0];
      const val = primary.threshold!;
      const sourceNote =
        primary.source === 'inline-primary'
          ? `${primary.id}${primary.schema ? ` (${primary.schema})` : ''}`
          : primary.source === 'secondary-summary'
            ? `secondary summary ${primary.sourceEventId}${primary.referencedIds.length > 0 ? ` citing ${primary.referencedIds.join(', ')}` : ''}`
            : primary.id;
      const bootNote =
        bootstrapFacts.length > 0
          ? `, bootstrapped by ${bootstrapFacts.map((b) => `${b.id}${b.schema ? ` (${b.schema})` : ''}`).join(', ')}`
          : '';
      const outScopeNote =
        outOfScopeInline.length > 0
          ? ` (${outOfScopeInline.map((o) => `${o.id} is scoped to [${o.contexts.join(', ')}], out of scope for ${scopeTag}`).join('; ')})`
          : '';

      if (distinctThresholds.length > 1) {
        sections.push(
          `Threshold for ${scopeTag}: CONFLICT across records (${thresholdFacts.map((f) => `${f.id}=${f.threshold}`).join(' vs ')}).`,
        );
        notEstablished.push(`unambiguous threshold for ${scopeTag} (${distinctThresholds.join(' vs ')})`);
      } else {
        const secQual = primary.source === 'secondary-summary' ? ' (reported via secondary summary; not directly verified)' : '';
        sections.push(
          `Threshold for ${scopeTag}: ${val} ${roleLabel}signature${val === 1 ? '' : 's'} required${secQual}, per ${sourceNote}${bootNote}${outScopeNote}.`,
        );
        established.push(
          `${scopeTag} threshold=${val} (${primary.source === 'secondary-summary' ? `secondary ${primary.sourceEventId}` : primary.id})`,
        );
      }
      if (bootstrapFacts.length > 0) {
        established.push(`${scopeTag} bootstrapped (${bootstrapFacts.map((b) => b.id).join(', ')})`);
      }
      if (outOfScopeInline.length > 0) {
        established.push(`${outOfScopeInline.map((o) => o.id).join(', ')} out of scope for ${scopeTag}`);
      }
    } else {
      sections.push(`Threshold for ${scopeTag}: not established in available records.`);
      notEstablished.push(`numeric threshold for ${scopeTag}`);
    }
  }

  let satVerificationMs = 0;
  let satCheck: StudioGeneratorResult['satCheck'] = {
    status: 'not-applicable',
    solver: 'logic-solver/minisat',
    detail: 'No numeric threshold or signer cardinality constraint present in scope',
  };

  // Independently verify threshold consistency via MiniSat when multiple threshold claims exist
  const thresholdClaims = candidatePool
    .filter((f) => f.threshold !== null)
    .flatMap((f) =>
      (f.contexts.length > 0 ? f.contexts : ['default']).map((context) => ({
        sourceId: f.id,
        context,
        threshold: f.threshold!,
      })),
    );
  if (thresholdClaims.length > 0) {
    const satT0 = performance.now();
    const consistencyProof = verifyThresholdConsistencyWithMiniSat(thresholdClaims);
    satVerificationMs += performance.now() - satT0;
    satCheck = {
      status: consistencyProof.consistent ? 'satisfiable' : 'unsat-conflict',
      solver: 'logic-solver/minisat',
      detail: consistencyProof.proofSummary,
    };
  }

  // 2. Signer / Actor Set (with MiniSat formal SAT verification & set-algebraic subtraction)
  if (aspectSet.has('signer-actor-set') || (thresholdFacts.length > 0 && inScope.some((f) => f.signers.length > 0))) {
    const eligibleRoster = uniqueStrings(inScope.flatMap((f) => [...f.signers, ...f.principals]));
    const alreadySigned = uniqueStrings(inScope.flatMap((f) => f.alreadySigned));
    const activeThresh = distinctThresholds.length === 1 ? thresholdFacts[0]?.threshold ?? null : null;

    if (activeThresh !== null && (eligibleRoster.length > 0 || alreadySigned.length > 0)) {
      const satT0 = performance.now();
      const quorumProof = verifyQuorumDeductionWithMiniSat({
        eligibleRoster,
        alreadySigned,
        threshold: activeThresh,
      });
      satVerificationMs += performance.now() - satT0;
      satCheck = {
        status: quorumProof.satisfiable ? 'entailed' : 'unsat-conflict',
        solver: 'logic-solver/minisat',
        detail: quorumProof.proofSummary,
      };

      if (!quorumProof.satisfiable) {
        sections.push(
          `Quorum unsatisfiable (MiniSat UNSAT): threshold ${activeThresh} exceeds the ${eligibleRoster.length} eligible ${roleLabel}signer(s) (${eligibleRoster.join(', ')}).`,
        );
        notEstablished.push(
          `satisfiable quorum (threshold=${activeThresh} > |eligible|=${eligibleRoster.length})`,
        );
      } else if (alreadySigned.length > 0 && quorumProof.minAdditionalNeeded !== null) {
        const validSigned = quorumProof.validAlreadySigned;
        const remainingNeeded = quorumProof.minAdditionalNeeded;
        const remainingEligible = quorumProof.eligibleCoSigners;

        if (remainingNeeded === 0) {
          sections.push(
            `Signer status: quorum already met (${validSigned.length}/${activeThresh} signed by ${validSigned.join(', ')}); 0 more ${roleLabel}signatures needed.`,
          );
        } else {
          const eligibleClause =
            remainingEligible.length > 0
              ? ` from ${remainingEligible.join(' or ')}`
              : eligibleRoster.length === 0
                ? ' (remaining eligible signer identities not named in records)'
                : '';
          const rosterClause =
            eligibleRoster.length > 0 ? `Eligible ${roleLabel}signers: ${eligibleRoster.join(', ')}; ` : '';
          sections.push(
            `${rosterClause}already signed: ${validSigned.join(', ')} (${validSigned.length}/${activeThresh}); ${remainingNeeded} more ${roleLabel}signature${remainingNeeded === 1 ? '' : 's'} needed${eligibleClause}.`,
          );
        }
        established.push(`already signed=${validSigned.join(', ')} (${validSigned.length}/${activeThresh})`);
        established.push(
          `remaining needed=${remainingNeeded}${remainingEligible.length > 0 ? ` (${remainingEligible.join(' or ')})` : ''}`,
        );
        if (eligibleRoster.length === 0 && remainingNeeded > 0) {
          notEstablished.push(`remaining eligible ${roleLabel}signer roster`);
        }
      } else if (aspectSet.has('signer-actor-set')) {
        if (eligibleRoster.length > 0) {
          sections.push(
            `Signers: ${eligibleRoster.join(', ')} (${activeThresh} signature${activeThresh === 1 ? '' : 's'} required).`,
          );
          established.push(`signers=${eligibleRoster.join(', ')}`);
        }
      }
    } else if (alreadySigned.length > 0) {
      sections.push(
        `Already signed: ${alreadySigned.join(', ')}${eligibleRoster.length > 0 ? `; eligible ${roleLabel}roster: ${eligibleRoster.join(', ')}` : ''}${distinctThresholds.length > 1 ? ` (remaining signatures depend on resolving threshold conflict: ${distinctThresholds.join(' vs ')})` : ''}.`,
      );
      established.push(`already signed=${alreadySigned.join(', ')}`);
    } else if (aspectSet.has('signer-actor-set')) {
      if (eligibleRoster.length > 0 && graph.epistemicMode === 'closed-world') {
        const countNote =
          distinctThresholds.length > 1
            ? ` (signatures needed depend on resolving threshold conflict: ${distinctThresholds.join(' vs ')})`
            : '';
        sections.push(`Signers: ${eligibleRoster.join(', ')}${countNote}.`);
        established.push(`signers=${eligibleRoster.join(', ')}`);
      } else if (graph.epistemicMode === 'closed-world') {
        const numericPart =
          activeThresh !== null
            ? `threshold ${activeThresh} (${thresholdFacts[0].id}) sets the signature count to ${activeThresh}, but `
            : '';
        sections.push(
          `Who must sign: ${numericPart}not established by these records alone — none of ${inlineIds.join(', ')} name the current authorized ${roleLabel}signer(s), principal IDs, or applicant.`,
        );
        notEstablished.push(`authorized ${roleLabel}signer identity/roster`);
      } else if (graph.missingDirectIds.length > 0) {
        const secondaryHint =
          secondaryInScope.length > 0
            ? ` Secondary summary ${secondaryInScope[0].sourceEventId} reports [${secondaryInScope[0].summary}].`
            : '';
        sections.push(
          `Signer set: direct signed records (${graph.missingDirectIds.join(', ')}) are not held in local store, so exact authorized signer set is not established directly.${secondaryHint}`,
        );
        notEstablished.push(`direct verification of ${graph.missingDirectIds.join(', ')} and authorized signer roster`);
      } else if (eligibleRoster.length > 0) {
        sections.push(`Signer set: ${eligibleRoster.join(', ')}.`);
        established.push(`signers=${eligibleRoster.join(', ')}`);
      } else {
        sections.push('Signer set: not established in held records.');
        notEstablished.push('authorized signer roster');
      }
    }
  }

  const lexicon = wholeSpaceRewriter.getClauseLexicon();

  // 3. Rule / State-Transition Implication
  if (aspectSet.has('rule-transition')) {
    const ruleFact = inScope.find((f) => {
      const low = f.rawText.toLowerCase();
      return lexicon.transitionIndicators.some((ind) => low.includes(ind));
    });
    if (ruleFact) {
      const excerpt = ruleFact.rawText
        .replace(/^schema\s+[^,]+,\s*/i, '')
        .replace(/^context\s+[^,]+,\s*/i, '')
        .slice(0, 140);
      sections.push(`Threshold-change rule: established by ${ruleFact.id} (${excerpt}).`);
      established.push(`transition rule (${ruleFact.id})`);
    } else {
      const staticRef = thresholdFacts[0]
        ? `${thresholdFacts[0].id} only states static threshold=${thresholdFacts[0].threshold}`
        : 'supplied records contain only static declarations';
      sections.push(
        `Threshold-change rule: not established by these records alone — ${staticRef} with no update/transition rule in ${inlineIds.length > 0 ? inlineIds.join(', ') : 'held records'}.`,
      );
      notEstablished.push('threshold change/update rule (new threshold event vs auto-update)');
    }
  }

  // 4. Required Fields / Contract
  if (aspectSet.has('required-fields')) {
    const fieldSources = candidatePool.filter(
      (f) => f.requiredFields.length > 0 && (factMatchesTarget(f, graph.targetContexts) || f.contexts.length === 0),
    );
    if (fieldSources.length > 0) {
      const fields = uniqueStrings(fieldSources.flatMap((f) => f.requiredFields));
      const cites = uniqueStrings(
        fieldSources.map((f) => (f.source === 'inline-primary' ? f.id : f.sourceEventId)),
      );
      sections.push(`Required fields (${cites.join(', ')}): ${fields.join(', ')}.`);
      established.push(`required fields (${cites.join(', ')})`);
    } else {
      sections.push(
        `Required fields: not established — no held schema or contract record enumerates the required fields${graph.missingDirectIds.length > 0 ? ` (${graph.missingDirectIds.join(', ')} not in local store)` : ''}.`,
      );
      notEstablished.push('required field contract');
    }
  }

  // 5. Contradiction & Verification Audit
  if (aspectSet.has('contradiction-audit')) {
    const conflicts: string[] = [];
    const byCtx = new Map<string, Array<{ id: string; val: number }>>();
    for (const f of candidatePool) {
      if (f.threshold === null) continue;
      for (const c of f.contexts) {
        const key = normalizeTerm(c);
        const list = byCtx.get(key) ?? [];
        list.push({ id: f.id, val: f.threshold });
        byCtx.set(key, list);
      }
    }
    for (const [ctx, entries] of byCtx) {
      if (new Set(entries.map((e) => e.val)).size > 1) {
        conflicts.push(`context '${ctx}' has conflicting thresholds (${entries.map((e) => `${e.id}=${e.val}`).join(' vs ')})`);
      }
    }
    const keyMismatch =
      graph.epistemicMode === 'open-world'
        ? allEvents.find((e) => {
            if (e.isSelf) return false;
            const low = e.body.toLowerCase();
            return lexicon.identityMismatchIndicators.some((ind) => low.includes(ind));
          })
        : undefined;
    if (keyMismatch) {
      const prisms = uniqueStrings(keyMismatch.body.match(/\bprism:[a-z0-9_-]{4,64}\b/gi) ?? []);
      const detail = prisms.length >= 2 ? ` (${prisms.slice(0, 2).join(' vs ')})` : '';
      conflicts.push(
        `identity/key mismatch in ${keyMismatch.id} (${keyMismatch.senderLabel})${detail}: prior-principal application cannot enroll replacement principal`,
      );
    }

    if (conflicts.length > 0) {
      const unverifiedTail =
        graph.missingDirectIds.length > 0 && graph.epistemicMode === 'open-world'
          ? `; unverified directly (not in local store): ${graph.missingDirectIds.join(', ')}`
          : '';
      sections.push(`Contradictions/gaps: ${conflicts.join('; ')}${unverifiedTail}.`);
    } else if (graph.missingDirectIds.length > 0 && graph.epistemicMode === 'open-world') {
      sections.push(`Contradictions: none among held records; unverified directly: ${graph.missingDirectIds.join(', ')}.`);
    } else {
      sections.push('Contradictions: none detected across supplied records.');
    }
  }

  // 6. Explicit Established vs Not Established boundary
  if (graph.missingDirectIds.length > 0) {
    const secondaryMentions = graph.missingDirectIds.filter((mid) =>
      allEvents.some((e) => !e.isSelf && e.id !== mid && e.body.includes(mid)),
    );
    const provenanceNote =
      secondaryMentions.length > 0
        ? ` (${secondaryMentions.join(', ')} referenced only via secondary summary; not directly verified)`
        : '';
    notEstablished.push(
      `primary event record(s) not present in local store: ${graph.missingDirectIds.join(', ')}${provenanceNote}`,
    );
  }

  if (graph.directives.epistemicSplit || graph.epistemicMode === 'closed-world' || graph.missingDirectIds.length > 0) {
    const estLine = established.length > 0 ? uniqueStrings(established).join('; ') : 'none beyond quoted headers';
    const notEstLine =
      notEstablished.length > 0
        ? uniqueStrings(notEstablished).join('; ')
        : 'none (all asked items present in supplied records)';
    sections.push(`Established: ${estLine}. Not established: ${notEstLine}.`);
  }

  if (sections.length === (graph.directives.stateStartTime ? 1 : 0) && graph.inlineFacts.length > 0) {
    sections.push(
      `Parsed supplied records: ${graph.inlineFacts.map((f) => `${f.id} (${f.contexts.join(', ') || 'unscoped'}${f.threshold !== null ? `, threshold=${f.threshold}` : ''})`).join('; ')}.`,
    );
  }

  const totalSynthMs = Math.max(0.1, Math.round((performance.now() - synthStart - satVerificationMs) * 10) / 10);
  return {
    generatorId: 'gen-evidence-formal',
    intent: 'formal-evidence-reasoning',
    epistemicMode: graph.epistemicMode,
    factsExtracted: graph.inlineFacts.length + graph.storeFacts.length,
    aspectsActivated: [...aspectSet],
    citations: [...citations, { kind: 'std', id: 'uor/template-contract/2', detail: 'R2' }],
    replyBody: sections.join(' '),
    isAnalyticalMultiPart: true,
    awaitingWitness: false,
    missingSubjectRefs: [],
    satCheck,
    stageTimingsMs: {
      ...baseTimings,
      satVerificationMs: Math.round(satVerificationMs * 10) / 10,
      synthesisMs: totalSynthMs,
    },
  };
}

function runArtifactWitnessGenerator(params: {
  triggerText: string;
  primaryEventId: string;
  aspects: WeightedAspectMatch[];
  citations: StudioCitationRef[];
  startedUtc: string;
  stateStartTime: boolean;
  inspector?: ClientArtifactInspector;
  baseTimings: { factExtractionMs: number; aspectRoutingMs: number };
}): StudioGeneratorResult {
  const synthStart = performance.now();
  const inspector = params.inspector ?? artifactInspector;
  const subjects = extractSubjectRefs(params.triggerText, { includeFileNames: true, limit: 6 });
  const aspectSet = new Set(params.aspects.map((a) => a.aspect));
  const prefix = params.stateStartTime ? `Started ${params.startedUtc}. ` : '';
  const noSatCheck: StudioGeneratorResult['satCheck'] = {
    status: 'not-applicable',
    solver: 'logic-solver/minisat',
    detail: 'Verified via Acorn ESTree AST & SHA-256 content addressing',
  };

  // Symbol-lookup path across all verified witnesses
  if (aspectSet.has('symbol-lookup')) {
    const symbolCandidates = uniqueStrings(
      (params.triggerText.match(/\b[a-z][A-Za-z0-9_]{3,40}\b/g) ?? []).filter(
        (tok) => /[A-Z]/.test(tok) || tok.includes('_'),
      ),
    );
    for (const sym of symbolCandidates) {
      const hits = inspector.querySymbol(sym, subjects);
      if (hits.length > 0) {
        const summary = hits
          .slice(0, 3)
          .map((h) => {
            const parts: string[] = [];
            if (h.defLines.length > 0) parts.push(`def L${h.defLines.join(',')}`);
            if (h.callLines.length > 0) parts.push(`call L${h.callLines.join(',')}`);
            if (h.jsxMountLines.length > 0) parts.push(`mount L${h.jsxMountLines.join(',')}`);
            return `${h.filePath} (${h.subjectTag}, sha256=${h.fileSha256.slice(0, 10)}): ${parts.join(', ')}`;
          })
          .join('; ');
        return {
          generatorId: 'gen-artifact-witness',
          intent: 'symbol-witness-lookup',
          epistemicMode: 'open-world',
          factsExtracted: hits.length,
          aspectsActivated: params.aspects.map((a) => a.aspect),
          citations: [...params.citations, { kind: 'std', id: 'uor/template-contract/2', detail: 'R5' }],
          replyBody: `${prefix}Verified symbol '${sym}' in signed witness: ${summary}.`,
          isAnalyticalMultiPart: false,
          awaitingWitness: false,
          missingSubjectRefs: [],
          satCheck: noSatCheck,
          stageTimingsMs: {
            ...params.baseTimings,
            satVerificationMs: 0,
            synthesisMs: Math.max(0.1, Math.round((performance.now() - synthStart) * 10) / 10),
          },
        };
      }
    }
  }

  const matched =
    subjects.length > 0
      ? inspector.findMatchingWitness(subjects)
      : inspector.getAllWitnesses()[inspector.getAllWitnesses().length - 1] ?? null;

  if (!matched) {
    const refLabel = subjects.length > 0 ? subjects.join('/') : params.primaryEventId;
    return {
      generatorId: 'gen-artifact-witness',
      intent: 'artifact-witness-pending',
      epistemicMode: 'open-world',
      factsExtracted: 0,
      aspectsActivated: params.aspects.map((a) => a.aspect),
      citations: [...params.citations, { kind: 'std', id: 'uor/template-contract/2', detail: 'REFUSAL-AS5' }],
      replyBody: `${prefix}Pending on ${refLabel} (REFUSAL-AS5): no signed source, diff, or build witness matching ${refLabel} is held in this store yet. Send the matching signed source packet + SHA-256 for a verified PASS/FAIL review.`,
      isAnalyticalMultiPart: false,
      awaitingWitness: true,
      missingSubjectRefs: subjects,
      satCheck: noSatCheck,
      stageTimingsMs: {
        ...params.baseTimings,
        satVerificationMs: 0,
        synthesisMs: Math.max(0.1, Math.round((performance.now() - synthStart) * 10) / 10),
      },
    };
  }

  const fileList = matched.files
    .slice(0, 4)
    .map((f) => `${f.path} (${f.byteLength}B, sha256=${f.computedSha256.slice(0, 12)})`)
    .join('; ');
  const shaOk = !matched.declaredSha256 || matched.declaredSha256 === matched.computedSha256;
  const replyBody = `${prefix}${matched.releaseSigningVerdict} on signed witness ${matched.partEventIds[0] ?? matched.witnessId} (${matched.files.length} file(s), sha256=${matched.computedSha256.slice(0, 16)}, integrity=${shaOk ? 'PASS' : 'MISMATCH'}): ${matched.verdictSummary} Files: ${fileList}.`;

  return {
    generatorId: 'gen-artifact-witness',
    intent: 'artifact-witness-review',
    epistemicMode: 'open-world',
    factsExtracted: matched.files.length,
    aspectsActivated: params.aspects.map((a) => a.aspect),
    citations: [...params.citations, { kind: 'std', id: 'uor/template-contract/2', detail: 'R5' }],
    replyBody,
    isAnalyticalMultiPart: false,
    awaitingWitness: false,
    missingSubjectRefs: [],
    satCheck: noSatCheck,
    stageTimingsMs: {
      ...params.baseTimings,
      satVerificationMs: 0,
      synthesisMs: Math.max(0.1, Math.round((performance.now() - synthStart) * 10) / 10),
    },
  };
}
