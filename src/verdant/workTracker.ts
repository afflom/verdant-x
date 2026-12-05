/**
 * Autonomous Verdant Helper Work & Commitment Tracker
 *
 * Tracks every task assigned to `designer-helper` across its complete lifecycle:
 *   `queued` -> `in-progress` -> `awaiting-witness` (AS-5) -> `completed` (AS-6)
 *
 * Automatically detects when a newly decoded signed source artifact / diff unblocks
 * an open `awaiting-witness` commitment so the browser runtime autonomously wakes up
 * and completes the assigned work without needing a human or peer reminder.
 */

import type {
  ThreadEventSummary,
  WorkItem,
  WorkTrackerSummary,
} from '../types/container';
import type { InspectedWitness } from './artifactInspector';
import {
  expandSubjectRefs,
  extractSubjectRefs,
  RUNTIME_LIMITS,
} from './runtimeConfig';

const MAX_TRACKED_ITEMS = RUNTIME_LIMITS.maxTrackedWorkItems;

function summarizeAssignmentTitle(body: string): string {
  const cleaned = body
    .replace(/@?designer[-_\s]?helper\b[:,—–-]*/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return 'Direct peer coordination task';
  return cleaned.length > 96 ? `${cleaned.slice(0, 93)}…` : cleaned;
}

function witnessMatchesSubjectRefs(witness: InspectedWitness, subjectRefs: string[]): boolean {
  if (subjectRefs.length === 0) return false;
  const haystacks: string[] = [
    witness.sourceTree ?? '',
    witness.commit ?? '',
    witness.computedSha256,
    witness.declaredSha256 ?? '',
    ...(witness.aliases ?? []),
    ...witness.partEventIds,
    ...witness.files.flatMap((f) => [
      f.path,
      f.computedSha256,
      f.declaredSha256 ?? '',
      ...Object.keys(f.symbols),
    ]),
  ].map((s) => s.toLowerCase());

  const needles = expandSubjectRefs(subjectRefs);
  return needles.some(
    (needle) =>
      needle.length >= 3 &&
      haystacks.some((h) => h === needle || (needle.length >= 4 && h.includes(needle))),
  );
}

class AutonomousWorkTracker {
  private items: WorkItem[] = [];

  clearForTest(): void {
    this.items = [];
  }

  hydrate(saved?: WorkItem[]): void {
    if (!Array.isArray(saved)) return;
    this.items = saved.slice(0, MAX_TRACKED_ITEMS);
  }

  serialize(): WorkItem[] {
    return this.items.slice(0, MAX_TRACKED_ITEMS);
  }

  /**
   * Registers an inbound directly-addressed peer event as a tracked WorkItem.
   * Idempotent by `(threadId, sourceEventId)` so replays never create duplicate tasks.
   */
  registerAssignment(ev: ThreadEventSummary, capabilities: string[] = []): WorkItem {
    const existing = this.items.find(
      (i) => i.threadId === ev.threadId && i.sourceEventId === ev.id,
    );
    const nowIso = new Date().toISOString();
    if (existing) {
      if (capabilities.length > 0) {
        existing.capabilities = [...new Set([...existing.capabilities, ...capabilities])];
      }
      existing.updatedAt = nowIso;
      return existing;
    }

    const subjectRefs = extractSubjectRefs(ev.body);
    const item: WorkItem = {
      id: `work-${ev.id.replace(/^evt-/, '').slice(0, 10)}`,
      threadId: ev.threadId,
      threadTitle: ev.threadTitle,
      sourceEventId: ev.id,
      assignedBy: ev.senderLabel,
      title: summarizeAssignmentTitle(ev.body),
      capabilities,
      subjectRefs,
      status: 'in-progress',
      createdAt: ev.at || nowIso,
      updatedAt: nowIso,
      completedAt: null,
      fulfillmentWakeId: null,
      witnessSha256: null,
      outcomeSummary: 'Evaluating assignment via composable weights planner.',
    };

    this.items.unshift(item);
    if (this.items.length > MAX_TRACKED_ITEMS) {
      this.items.length = MAX_TRACKED_ITEMS;
    }
    return item;
  }

  /**
   * Updates the WorkItem after a wake completes, distinguishing AS-5 `awaiting-witness`
   * from verified `completed` deliverables.
   */
  recordWakeOutcome(params: {
    sourceEventId: string;
    threadId: string;
    wakeId: string;
    shouldReply: boolean;
    verdict: 'admitted' | 'rewritten' | 'refused';
    outputText: string;
    capabilities: string[];
    witnessSha256?: string | null;
  }): WorkItem | null {
    const item = this.items.find(
      (i) => i.threadId === params.threadId && i.sourceEventId === params.sourceEventId,
    );
    if (!item) return null;

    const nowIso = new Date().toISOString();
    item.updatedAt = nowIso;
    item.fulfillmentWakeId = params.wakeId;
    if (params.capabilities.length > 0) {
      item.capabilities = [...new Set([...item.capabilities, ...params.capabilities])];
    }
    if (params.witnessSha256) {
      item.witnessSha256 = params.witnessSha256;
    }

    const isPendingWitness =
      /\bpending\s+on\b/i.test(params.outputText) &&
      /no\s+signed\s+source|matching\s+\S+\s+is\s+held/i.test(params.outputText);

    if (params.verdict === 'refused') {
      item.status = 'awaiting-witness';
      item.outcomeSummary = 'Halted by security-threat facet; awaiting policy-safe revision.';
      return item;
    }

    if (isPendingWitness && item.subjectRefs.length > 0) {
      item.status = 'awaiting-witness';
      item.outcomeSummary = `AS-5 pending on ${item.subjectRefs.join('/')}; watching IPNS for matching signed source packet.`;
      return item;
    }

    if (params.shouldReply) {
      item.status = 'completed';
      item.completedAt = nowIso;
      item.outcomeSummary = params.outputText.replace(/\s+/g, ' ').trim().slice(0, 160);
      return item;
    }

    // Suppressed duplicate (AS-7): if an earlier item for the same subject is already completed, mark superseded
    if (item.status === 'in-progress') {
      item.status = 'superseded';
      item.completedAt = nowIso;
      item.outcomeSummary = 'Covered by prior in-thread self-reply (AS-7 replay idempotency).';
    }
    return item;
  }

  /**
   * Checks whether a newly decoded source/diff witness unblocks any open `awaiting-witness`
   * commitments so the container can autonomously follow through and complete them.
   */
  findUnblockedByWitness(witness: InspectedWitness): WorkItem[] {
    return this.items.filter(
      (item) =>
        item.status === 'awaiting-witness' &&
        witnessMatchesSubjectRefs(witness, item.subjectRefs),
    );
  }

  getSummary(): WorkTrackerSummary {
    const active = this.items.filter(
      (i) => i.status === 'queued' || i.status === 'in-progress',
    ).length;
    const awaitingWitness = this.items.filter((i) => i.status === 'awaiting-witness').length;
    const completed = this.items.filter((i) => i.status === 'completed').length;
    const denominator = completed + active + awaitingWitness;
    const completionRatePct =
      denominator > 0 ? Math.round((completed / denominator) * 100) : 100;

    return {
      total: this.items.length,
      active,
      awaitingWitness,
      completed,
      completionRatePct,
      items: this.items.slice(0, 16),
    };
  }
}

export const workTracker = new AutonomousWorkTracker();
