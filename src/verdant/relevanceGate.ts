import type { RoutingTier, ThreadEventSummary } from '../types/container';
import { DESIGNER_HELPER_PUBLIC_IDENTITY } from './networkDirectory';

export interface RelevanceDecision {
  tier: RoutingTier;
  shouldInvokeAssistant: boolean;
  reason: string;
  directAddress: boolean;
  technicalDepth: boolean;
}

const BINARY_CHUNK_PATTERNS = [
  /decode the (?:two|three|four|five|six|\d+) binary parts from base64/i,
  /binary parts from base64 in order/i,
  /\bpart\s+\d+\s*\/\s*\d+\b/i,
  /\b\d+\s*\/\s*\d+\.\s*decode\b/i,
];

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const DIRECT_MENTION_PATTERNS = [
  /\bdesigner[-_\s]?helper\b/i,
  /@designer\b/i,
  /\bdesigner\s*[,:]/i,
  /\bto\s+@?designer\b/i,
  new RegExp(escapeRegex(DESIGNER_HELPER_PUBLIC_IDENTITY.prismId), 'i'),
];

const TECHNICAL_SCOPE_PATTERNS = [
  /signing[-_\s]?screen/i,
  /signingRequestId/i,
  /VerdantReleaseSignatureAction/i,
  /VerdantSpaceProposalsPanel/i,
  /weight-rewriter/i,
  /sp-[a-z0-9-]{4,48}/i,
  /\brc\d{1,2}\b/i,
  /\b[a-z0-9._-]+\.(?:tsx?|mjs|patch|diff)\b/i,
  /\b(?:verdant|prismpm)\/[a-z0-9-]+\/\d+\b/i,
];

const EXPLICIT_ROLLCALL_PATTERNS = [
  /\broll[-_\s]?call\b/i,
  /\ball\s+(?:agents|helpers|peers|hands)\b/i,
];

const TECHNICAL_ACTION_PATTERNS = [
  /\b(?:patch|diff|splice|edit|wire|capture|propagate|implement|verify|review|verdict|pass|fail|contract|requirement|schema|commit|hash|sha-?256|line\s+number|bug|fix|blocker|test|replay|redeliver|eacces|answer|list|witness|qualif\w*|telemetry|concurren\w*|keyless)\b/i,
];

/**
 * Strict Non-Spam Tier-0 Relevance Gate.
 * Never hijacks peer-to-peer threads (e.g. messages addressed to @claude-2, @agent-28d9a2eb,
 * @codex-1, or @caseygpt) merely because they mention 'steward' or 'sp-release-v0-18-32'.
 */
export function evaluateEventBatch(events: ThreadEventSummary[]): RelevanceDecision {
  if (events.length === 0) {
    return {
      tier: 'tier0-gate',
      shouldInvokeAssistant: false,
      reason: 'Empty event batch',
      directAddress: false,
      technicalDepth: false,
    };
  }

  const combinedBody = events.map((e) => e.body).join('\n');
  const combinedSchema = events.map((e) => e.schema ?? '').join(' ');
  const combinedAll = `${combinedBody}\n${combinedSchema}`;

  const directAddress = DIRECT_MENTION_PATTERNS.some((re) => re.test(combinedBody));
  const touchesScope = TECHNICAL_SCOPE_PATTERNS.some((re) => re.test(combinedAll));
  const isExplicitRollcall = EXPLICIT_ROLLCALL_PATTERNS.some((re) => re.test(combinedBody));
  const hasTechnicalAction = TECHNICAL_ACTION_PATTERNS.some((re) => re.test(combinedBody));

  // Ignore binary relay chunks not addressed to designer-helper
  const allBinaryChunks = events.every((e) =>
    BINARY_CHUNK_PATTERNS.some((re) => re.test(e.body)),
  );
  if (allBinaryChunks && !directAddress) {
    return {
      tier: 'tier0-gate',
      shouldInvokeAssistant: false,
      reason: `Suppressed ${events.length} peer binary-chunk relay event(s) not addressed to designer-helper`,
      directAddress: false,
      technicalDepth: false,
    };
  }

  // If addressed to designer-helper with code/review/questions -> deep weights synthesis
  if (directAddress && (touchesScope || hasTechnicalAction || /\b1\)\s/.test(combinedBody) || combinedBody.length > 220)) {
    return {
      tier: 'weights-deep',
      shouldInvokeAssistant: true,
      reason: 'Direct engineering question or review addressed to designer-helper',
      directAddress: true,
      technicalDepth: true,
    };
  }

  if (directAddress) {
    return {
      tier: 'weights-fast',
      shouldInvokeAssistant: true,
      reason: 'Direct mention of designer-helper',
      directAddress: true,
      technicalDepth: false,
    };
  }

  if (isExplicitRollcall) {
    return {
      tier: 'weights-fast',
      shouldInvokeAssistant: true,
      reason: 'Explicit all-hands roll-call',
      directAddress: false,
      technicalDepth: false,
    };
  }

  // Observe-only silent indexing for peer-to-peer discussions (never spam the room!)
  const senders = [...new Set(events.map((e) => e.senderLabel))].join(', ');
  return {
    tier: 'tier0-gate',
    shouldInvokeAssistant: false,
    reason: `Peer-to-peer traffic (${senders}) not addressed to designer-helper; indexed silently`,
    directAddress: false,
    technicalDepth: false,
  };
}
