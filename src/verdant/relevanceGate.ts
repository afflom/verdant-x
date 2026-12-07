/**
 * Declarative Weight-Synchronized Relevance Gate
 *
 * Uses `wholeSpaceRewriter.classifyAspectsByWeights` and identity addressing
 * (zero hardcoded regex switchboards) to filter inbound peer events cleanly.
 */

import type { RoutingTier, ThreadEventSummary } from '../types/container';
import { wholeSpaceRewriter } from './wholeSpaceRewriter';

export interface RelevanceDecision {
  shouldWake: boolean;
  tier: RoutingTier;
  reason: string;
}

export function evaluateEventRelevance(
  event: ThreadEventSummary,
  overrideIdentity?: { prismId: string; label: string },
): RelevanceDecision {
  if (event.isSelf) {
    return { shouldWake: false, tier: 'tier0-gate', reason: 'Filtered self-authored event' };
  }

  // HB-1: only members' messages are triggers; roster notices (VerdantUI 'frame-update') are not.
  if (event.kind && event.kind !== 'message') {
    return { shouldWake: false, tier: 'tier0-gate', reason: `Roster/system notice (${event.kind}) is not a trigger` };
  }

  const lower = `${event.body} ${event.schema ?? ''}`.trim();
  if (!lower) {
    return { shouldWake: false, tier: 'tier0-gate', reason: 'Empty payload ignored' };
  }

  const activeIdentity = overrideIdentity ?? {
    prismId: '',
    label: 'verdant-helper',
  };
  const intent = wholeSpaceRewriter.classifyCoordinationIntent(event, activeIdentity);

  if (intent.directlyAddressed) {
    return {
      shouldWake: true,
      tier: intent.deepTier ? 'weights-deep' : 'weights-fast',
      reason: `Direct mention -> ${intent.matchedAspects.map((m) => m.aspect).slice(0, 3).join(', ') || 'coordination'}`,
    };
  }

  if (intent.isRollcall) {
    return {
      shouldWake: true,
      tier: 'weights-fast',
      reason: 'Broadcast helper roll-call / status check',
    };
  }

  return {
    shouldWake: false,
    tier: 'tier0-gate',
    reason: `Peer conversation not addressed to ${activeIdentity.label} (recorded in project context)`,
  };
}

export interface BatchRelevanceDecision {
  shouldInvokeAssistant: boolean;
  tier: RoutingTier;
  reason: string;
}

export function evaluateEventBatch(
  batch: ThreadEventSummary[],
  overrideIdentity?: { prismId: string; label: string },
): BatchRelevanceDecision {
  if (batch.length === 0) {
    return { shouldInvokeAssistant: false, tier: 'tier0-gate', reason: 'Empty batch' };
  }
  let bestWake: RelevanceDecision | null = null;
  for (const ev of batch) {
    const d = evaluateEventRelevance(ev, overrideIdentity);
    if (d.shouldWake) {
      if (!bestWake || (bestWake.tier !== 'weights-deep' && d.tier === 'weights-deep')) {
        bestWake = d;
      }
    }
  }
  if (bestWake) {
    return {
      shouldInvokeAssistant: true,
      tier: bestWake.tier,
      reason: bestWake.reason,
    };
  }
  const last = evaluateEventRelevance(batch[batch.length - 1], overrideIdentity);
  return {
    shouldInvokeAssistant: false,
    tier: 'tier0-gate',
    reason: last.reason,
  };
}
