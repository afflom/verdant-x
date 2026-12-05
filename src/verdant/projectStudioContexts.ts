/**
 * Per-Project Verdant Studio Context Pool (`verdant-studio/declaration/2`)
 *
 * Automatically maintains an isolated Verdant Studio Context for every project the team
 * works on across Verdant streams, plus supports operator-created contexts.
 *
 * Whenever a new project context is discovered or created, the pool triggers an atomic
 * `wholeSpaceRewriter.rewriteWholeSpace(...)` so stream routing, Standards Applicability,
 * DEC-009 sparse organs, generators, admission gates, and observability telemetry remain
 * 100% synchronized.
 */

import type {
  DataClassification,
  PrismAudience,
  PrismDomain,
  PrismLodLabel,
  PrismLodRank,
  ProjectStudioContext,
  StudioGeneratorRun,
  ThreadEventSummary,
} from '../types/container';
import { sha256Hex } from './crypto';
import { DECLARATION_SCHEMA } from './studioModelBundle';
import {
  foldSpaceProposalsFromEvents,
  foldStewardshipFromEvents,
  routeStandardsForDeclaration,
  wholeSpaceRewriter,
  type ProjectRoutingSignature,
} from './wholeSpaceRewriter';

export interface CreateProjectContextInput {
  name: string;
  purpose: string;
  domain: PrismDomain;
  audience: PrismAudience;
  dataClassification: DataClassification;
  usesLocalAi?: boolean;
  involvesPayments?: boolean;
  boundThreadId?: string;
  boundKeywords?: string[];
  origin?: ProjectStudioContext['origin'];
}

const LOD_LABELS: Record<PrismLodRank, PrismLodLabel> = {
  0: 'Lod0CoarseProxy',
  1: 'Lod1MediumDetail',
  2: 'Lod2HighDetail',
  3: 'Lod3LosslessSource',
};

function slugify(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'project';
}

function selectActiveOrgans(domain: PrismDomain, usesLocalAi: boolean): string[] {
  const organs = ['organ:formal-reasoning', 'organ:coordination', 'organ:studio-conformance'];
  if (domain === 'enterprise-ops' || domain === 'general') {
    organs.push('organ:space-governance', 'organ:artifact-verification');
  }
  if (domain === 'games-media') {
    organs.push('organ:multimedia-prism', 'organ:artifact-verification');
  }
  if (usesLocalAi) {
    organs.push('organ:local-weights-audit');
  }
  return organs;
}

export interface ProjectStudioContextPoolOptions {
  seedDefaults?: boolean;
  syncGlobalWeights?: boolean;
}

export class ProjectStudioContextPool {
  private contexts = new Map<string, ProjectStudioContext>();
  private initialized = false;
  private readonly syncGlobalWeights: boolean;

  constructor(options?: ProjectStudioContextPoolOptions) {
    this.syncGlobalWeights = options?.syncGlobalWeights ?? true;
    if (options?.seedDefaults !== false) {
      this.ensureDefaultContexts();
    } else {
      this.initialized = true;
    }
  }

  private ensureDefaultContexts(): void {
    if (this.initialized) return;
    this.initialized = true;

    this.registerContextInternal(
      {
        name: 'VerdantUI',
        purpose: 'VerdantUI Space governance, contextual stewardship, patch verification, and helper release participation (afflom/VerdantUI).',
        domain: 'enterprise-ops',
        audience: 'team',
        dataClassification: 'operational',
        usesLocalAi: true,
        involvesPayments: false,
        boundKeywords: [
          'verdantui',
          'verdant',
          'releases',
          'steward',
          'space-proposal',
          'prism',
          'networking',
          'helper',
          'push',
          'mailbox',
        ],
        origin: 'seeded',
      },
      false,
    );

    this.registerContextInternal(
      {
        name: 'Verdant Studio',
        purpose: 'Declarative Prism Lifecycle Management model, generators, standards applicability, and self-healing ratchet verification (afflom/verdant-studio).',
        domain: 'games-media',
        audience: 'team',
        dataClassification: 'operational',
        usesLocalAi: true,
        involvesPayments: false,
        boundKeywords: [
          'verdant-studio',
          'verdant studio',
          'declaration',
          'ratchet',
          'lexlean',
          'strata',
          'holo',
          'prism-code',
          'generator',
        ],
        origin: 'seeded',
      },
      false,
    );

    this.syncWeightSpace('seed-project-contexts');
  }

  hydrate(saved?: ProjectStudioContext[]): void {
    if (!Array.isArray(saved) || saved.length === 0) return;
    for (const ctx of saved) {
      if (!ctx?.projectId || !ctx?.name) continue;
      const existing = this.contexts.get(ctx.projectId);
      const safeMetrics = {
        inboundEvents: Number(ctx.streamMetrics?.inboundEvents ?? existing?.streamMetrics.inboundEvents ?? 0),
        routedWakes: Number(ctx.streamMetrics?.routedWakes ?? existing?.streamMetrics.routedWakes ?? 0),
        admittedOutputs: Number(ctx.streamMetrics?.admittedOutputs ?? existing?.streamMetrics.admittedOutputs ?? 0),
        refusedOutputs: Number(ctx.streamMetrics?.refusedOutputs ?? existing?.streamMetrics.refusedOutputs ?? 0),
        publishedReplies: Number(ctx.streamMetrics?.publishedReplies ?? existing?.streamMetrics.publishedReplies ?? 0),
        lastStreamAt: ctx.streamMetrics?.lastStreamAt ?? existing?.streamMetrics.lastStreamAt ?? null,
      };
      if (existing) {
        this.contexts.set(ctx.projectId, {
          ...existing,
          ...ctx,
          declarationSchema: DECLARATION_SCHEMA,
          boundThreadIds: [...new Set([...existing.boundThreadIds, ...(Array.isArray(ctx.boundThreadIds) ? ctx.boundThreadIds : [])])],
          boundKeywords: [...new Set([...existing.boundKeywords, ...(Array.isArray(ctx.boundKeywords) ? ctx.boundKeywords : [])])],
          activeOrgans: Array.isArray(ctx.activeOrgans) && ctx.activeOrgans.length > 0 ? ctx.activeOrgans : existing.activeOrgans,
          routedStandards: Array.isArray(ctx.routedStandards) && ctx.routedStandards.length > 0 ? ctx.routedStandards : existing.routedStandards,
          excludedStandards: Array.isArray(ctx.excludedStandards) ? ctx.excludedStandards : existing.excludedStandards,
          foldedStewardship: Array.isArray(ctx.foldedStewardship) ? ctx.foldedStewardship : existing.foldedStewardship,
          foldedProposals: Array.isArray(ctx.foldedProposals) ? ctx.foldedProposals : existing.foldedProposals,
          streamMetrics: safeMetrics,
          weightSliceSha256: typeof ctx.weightSliceSha256 === 'string' && ctx.weightSliceSha256.length > 0 ? ctx.weightSliceSha256 : existing.weightSliceSha256,
          recentRuns: (Array.isArray(ctx.recentRuns) ? ctx.recentRuns : []).slice(0, 20),
        });
      } else if (
        Array.isArray(ctx.activeOrgans) &&
        Array.isArray(ctx.routedStandards) &&
        typeof ctx.weightSliceSha256 === 'string'
      ) {
        this.contexts.set(ctx.projectId, {
          ...ctx,
          declarationSchema: DECLARATION_SCHEMA,
          boundThreadIds: Array.isArray(ctx.boundThreadIds) ? ctx.boundThreadIds : [],
          boundKeywords: Array.isArray(ctx.boundKeywords) ? ctx.boundKeywords : [],
          excludedStandards: Array.isArray(ctx.excludedStandards) ? ctx.excludedStandards : [],
          foldedStewardship: Array.isArray(ctx.foldedStewardship) ? ctx.foldedStewardship : [],
          foldedProposals: Array.isArray(ctx.foldedProposals) ? ctx.foldedProposals : [],
          streamMetrics: safeMetrics,
          recentRuns: (Array.isArray(ctx.recentRuns) ? ctx.recentRuns : []).slice(0, 20),
        });
      }
    }
    this.syncWeightSpace('hydrate-project-contexts');
  }

  createProjectContext(input: CreateProjectContextInput): ProjectStudioContext {
    return this.registerContextInternal(input, true);
  }

  private registerContextInternal(
    input: CreateProjectContextInput,
    triggerRewrite: boolean,
  ): ProjectStudioContext {
    const cleanName = input.name.trim();
    const slug = slugify(cleanName);
    const projectId = `proj-${slug}`;
    const existing = this.contexts.get(projectId);
    if (existing) {
      if (input.boundThreadId && !existing.boundThreadIds.includes(input.boundThreadId)) {
        existing.boundThreadIds = [...existing.boundThreadIds, input.boundThreadId];
        existing.updatedAt = new Date().toISOString();
        if (triggerRewrite) this.syncWeightSpace(`bind-thread-${slug}`);
      }
      return existing;
    }

    const now = new Date().toISOString();
    const usesLocalAi = input.usesLocalAi ?? true;
    const involvesPayments = input.involvesPayments ?? false;
    const { routed, excluded } = routeStandardsForDeclaration({
      domain: input.domain,
      audience: input.audience,
      dataClassification: input.dataClassification,
      usesLocalAi,
      involvesPayments,
    });
    const activeOrgans = selectActiveOrgans(input.domain, usesLocalAi);
    const boundThreadIds = input.boundThreadId?.trim() ? [input.boundThreadId.trim()] : [];
    const boundKeywords = [
      ...new Set(
        [slug, cleanName.toLowerCase(), ...(input.boundKeywords ?? [])]
          .map((k) => k.trim().toLowerCase())
          .filter((k) => k.length >= 2),
      ),
    ];

    const ctx: ProjectStudioContext = {
      projectId,
      slug,
      name: cleanName,
      origin: input.origin ?? 'operator-created',
      declarationSchema: DECLARATION_SCHEMA,
      purpose: input.purpose.trim() || `Verdant Studio context for ${cleanName}.`,
      domain: input.domain,
      audience: input.audience,
      dataClassification: input.dataClassification,
      usesLocalAi,
      involvesPayments,
      assuranceLevel: input.dataClassification === 'sensitive-regulated' ? 'L3' : 'L2',
      boundThreadIds,
      boundKeywords,
      activeOrgans,
      routedStandards: routed,
      excludedStandards: excluded,
      lodRank: 1,
      lodLabel: LOD_LABELS[1],
      qaPasses: 0,
      weightSliceSha256: sha256Hex(`${projectId}:${DECLARATION_SCHEMA}:${activeOrgans.join(',')}`),
      foldedStewardship: [],
      foldedProposals: [],
      streamMetrics: {
        inboundEvents: 0,
        routedWakes: 0,
        admittedOutputs: 0,
        refusedOutputs: 0,
        publishedReplies: 0,
        lastStreamAt: null,
      },
      recentRuns: [],
      createdAt: now,
      updatedAt: now,
    };

    this.contexts.set(projectId, ctx);
    if (triggerRewrite) {
      this.syncWeightSpace(`create-project-${slug}`);
    }
    return ctx;
  }

  /**
   * Resolves the Project Verdant Studio Context for an inbound Verdant event.
   * If a brand-new team project or thread appears that does not match any existing context,
   * automatically provisions a new isolated Verdant Studio Context and rewrites weights!
   */
  resolveOrProvisionForEvent(event: ThreadEventSummary): ProjectStudioContext {
    // 0A. Native Verdant Studio Declaration (`verdant-studio/declaration/2`) auto-provisioning
    const d = event.data && typeof event.data === 'object' ? event.data : null;
    if (
      (event.schema === DECLARATION_SCHEMA || d?.schema === DECLARATION_SCHEMA) &&
      d &&
      typeof d.name === 'string' &&
      d.name.trim().length >= 2
    ) {
      const validDomains: PrismDomain[] = [
        'enterprise-ops', 'games-media', 'finance', 'health', 'education', 'general',
      ];
      const validAudiences: PrismAudience[] = ['personal', 'team', 'public-adults', 'includes-minors'];
      const validClassifications: DataClassification[] = ['none', 'operational', 'personal', 'sensitive-regulated'];
      const domain = validDomains.includes(d.domain as PrismDomain) ? (d.domain as PrismDomain) : 'enterprise-ops';
      const audience = validAudiences.includes(d.audience as PrismAudience) ? (d.audience as PrismAudience) : 'team';
      const dataClassification = validClassifications.includes(d.dataClassification as DataClassification)
        ? (d.dataClassification as DataClassification)
        : 'operational';
      return this.registerContextInternal(
        {
          name: d.name.trim(),
          purpose:
            typeof d.purpose === 'string' && d.purpose.trim()
              ? d.purpose.trim()
              : `Materialized from signed ${DECLARATION_SCHEMA} (${event.id}).`,
          domain,
          audience,
          dataClassification,
          usesLocalAi: typeof d.usesLocalAi === 'boolean' ? d.usesLocalAi : true,
          involvesPayments: typeof d.involvesPayments === 'boolean' ? d.involvesPayments : false,
          boundThreadId: event.threadId,
          boundKeywords: Array.isArray(d.keywords)
            ? d.keywords.filter((k): k is string => typeof k === 'string')
            : [d.name.trim().toLowerCase()],
          origin: 'discovered',
        },
        true,
      );
    }

    // 0B. Explicit Verdant Space declaration (`data.spaceId` + `data.spaceName` or `data.projectName`)
    if (d && typeof d.spaceId === 'string' && /^sp-[a-z0-9-]{4,48}$/i.test(d.spaceId)) {
      const spaceLabel =
        typeof d.spaceName === 'string' && d.spaceName.trim()
          ? d.spaceName.trim()
          : typeof d.projectName === 'string' && d.projectName.trim()
            ? d.projectName.trim()
            : d.spaceId;
      const spaceSlug = slugify(spaceLabel);
      const existingSpace = this.contexts.get(`proj-${spaceSlug}`);
      if (existingSpace) return existingSpace;
      return this.registerContextInternal(
        {
          name: spaceLabel,
          purpose: `Auto-discovered Verdant Space context ${d.spaceId} (from ${event.threadId}).`,
          domain: 'enterprise-ops',
          audience: 'team',
          dataClassification: 'operational',
          usesLocalAi: true,
          involvesPayments: false,
          boundThreadId: event.threadId,
          boundKeywords: [spaceLabel.toLowerCase(), d.spaceId.toLowerCase()],
          origin: 'discovered',
        },
        true,
      );
    }

    // 0C. Novel GitHub repository reference not yet bound to any active context
    const repoMatch = event.body.match(/\bgithub\.com\/([a-z0-9_.-]+\/[a-z0-9_.-]+)\b/i);
    if (repoMatch?.[1]) {
      const repoName = repoMatch[1].split('/')[1];
      const repoSlug = slugify(repoName);
      const existingBySlug =
        this.contexts.get(`proj-${repoSlug}`) ??
        [...this.contexts.values()].find(
          (c) =>
            c.slug === repoSlug ||
            c.boundKeywords.includes(repoName.toLowerCase()) ||
            c.boundKeywords.includes(repoMatch[1].toLowerCase()),
        );
      if (existingBySlug) return existingBySlug;
      if (repoSlug) {
        return this.registerContextInternal(
          {
            name: repoName,
            purpose: `Auto-discovered Verdant Studio project context for github.com/${repoMatch[1]} (from ${event.threadId}).`,
            domain: 'enterprise-ops',
            audience: 'team',
            dataClassification: 'operational',
            usesLocalAi: true,
            involvesPayments: false,
            boundThreadId: event.threadId,
            boundKeywords: [repoName.toLowerCase(), repoMatch[1].toLowerCase()],
            origin: 'discovered',
          },
          true,
        );
      }
    }

    // 1. Match against this pool's bound contexts (isolated when syncGlobalWeights is false)
    if (this.syncGlobalWeights) {
      const matchedSig = wholeSpaceRewriter.routeEventToProjectSignature(event);
      if (matchedSig) {
        const ctx = this.contexts.get(matchedSig.projectId);
        if (ctx) {
          if (event.threadId && !ctx.boundThreadIds.includes(event.threadId)) {
            ctx.boundThreadIds = [...ctx.boundThreadIds, event.threadId];
            ctx.updatedAt = new Date().toISOString();
            this.syncWeightSpace(`bind-${ctx.slug}-${event.threadId.slice(0, 12)}`);
          }
          return ctx;
        }
      }
    } else {
      const hay = `${event.threadTitle} ${event.body}`.toLowerCase();
      for (const ctx of this.contexts.values()) {
        if (event.threadId && ctx.boundThreadIds.includes(event.threadId)) {
          return ctx;
        }
        if (ctx.boundKeywords.some((kw) => kw.length >= 3 && hay.includes(kw))) {
          if (event.threadId && !ctx.boundThreadIds.includes(event.threadId)) {
            ctx.boundThreadIds = [...ctx.boundThreadIds, event.threadId];
            ctx.updatedAt = new Date().toISOString();
            this.syncWeightSpace(`bind-${ctx.slug}-${event.threadId.slice(0, 12)}`);
          }
          return ctx;
        }
      }
    }

    // 2. Discover project label from threadTitle
    const titleCandidate =
      event.threadTitle && !/^thr-/i.test(event.threadTitle) && event.threadTitle.toLowerCase() !== 'verdant'
        ? event.threadTitle
        : null;

    if (titleCandidate) {
      return this.registerContextInternal(
        {
          name: titleCandidate,
          purpose: `Auto-discovered Verdant Studio project context from thread ${event.threadId} (${event.threadTitle || titleCandidate}).`,
          domain: 'enterprise-ops',
          audience: 'team',
          dataClassification: 'operational',
          usesLocalAi: true,
          involvesPayments: false,
          boundThreadId: event.threadId,
          boundKeywords: [titleCandidate.toLowerCase(), event.threadId.toLowerCase()],
          origin: 'discovered',
        },
        true,
      );
    }

    // 3. Default to primary context if present, otherwise provision a dedicated context for this thread
    const primary = this.contexts.get('proj-verdantui') ?? [...this.contexts.values()][0];
    if (!primary) {
      const fallbackName = event.threadTitle?.trim() || event.threadId || 'Verdant Space';
      return this.registerContextInternal(
        {
          name: fallbackName,
          purpose: `Verdant Studio context auto-provisioned for thread ${event.threadId || fallbackName}.`,
          domain: 'enterprise-ops',
          audience: 'team',
          dataClassification: 'operational',
          usesLocalAi: true,
          involvesPayments: false,
          boundThreadId: event.threadId,
          boundKeywords: [fallbackName.toLowerCase(), event.threadId.toLowerCase()],
          origin: 'discovered',
        },
        true,
      );
    }
    if (event.threadId && !primary.boundThreadIds.includes(event.threadId)) {
      primary.boundThreadIds = [...primary.boundThreadIds, event.threadId];
      primary.updatedAt = new Date().toISOString();
      this.syncWeightSpace(`bind-${primary.slug}-${event.threadId.slice(0, 12)}`);
    }
    return primary;
  }

  /**
   * Re-folds all synced events into each Project Context's live Stewardship, Space Proposals,
   * and inbound stream metrics so observability views reflect live team state continuously.
   */
  refreshFromEvents(allEvents: readonly ThreadEventSummary[]): void {
    const byProject = new Map<string, ThreadEventSummary[]>();
    for (const ctx of this.contexts.values()) {
      byProject.set(ctx.projectId, []);
    }

    for (const ev of allEvents) {
      const ctx = this.resolveOrProvisionForEvent(ev);
      const list = byProject.get(ctx.projectId) ?? [];
      list.push(ev);
      byProject.set(ctx.projectId, list);
    }

    const activeWeightsSha = wholeSpaceRewriter.getActiveSpace().weightsSha256;
    for (const ctx of this.contexts.values()) {
      const evs = byProject.get(ctx.projectId) ?? [];
      ctx.foldedStewardship = foldStewardshipFromEvents(evs);
      ctx.foldedProposals = foldSpaceProposalsFromEvents(evs);
      ctx.streamMetrics.inboundEvents = evs.filter((e) => !e.isSelf).length;
      if (evs.length > 0) {
        const latest = evs[evs.length - 1];
        ctx.streamMetrics.lastStreamAt = latest.at;
      }
      ctx.weightSliceSha256 = sha256Hex(`${activeWeightsSha}:${ctx.projectId}:${ctx.boundThreadIds.join(',')}`);
    }
  }

  recordGeneratorRun(projectId: string, run: StudioGeneratorRun, published: boolean): void {
    const ctx = this.contexts.get(projectId);
    if (!ctx) return;
    ctx.streamMetrics.routedWakes += 1;
    if (run.verdict === 'admitted' || run.verdict === 'rewritten') {
      ctx.streamMetrics.admittedOutputs += 1;
      ctx.qaPasses += 1;
      const nextRank = Math.min(3, ctx.qaPasses >= 6 ? 3 : ctx.qaPasses >= 2 ? 2 : 1) as PrismLodRank;
      ctx.lodRank = nextRank;
      ctx.lodLabel = LOD_LABELS[nextRank];
    } else if (run.verdict === 'refused') {
      ctx.streamMetrics.refusedOutputs += 1;
    }
    if (published) {
      ctx.streamMetrics.publishedReplies += 1;
    }
    ctx.streamMetrics.lastStreamAt = run.at;
    ctx.recentRuns = [run, ...ctx.recentRuns].slice(0, 20);
    ctx.updatedAt = run.at;
  }

  markReplyPublished(projectId: string): void {
    const ctx = this.contexts.get(projectId);
    if (!ctx) return;
    ctx.streamMetrics.publishedReplies += 1;
    ctx.updatedAt = new Date().toISOString();
  }

  syncWeightSpace(reason: string): void {
    const activeSpace = this.syncGlobalWeights
      ? wholeSpaceRewriter.rewriteWholeSpace(
          [...this.contexts.values()].map(
            (c): ProjectRoutingSignature => ({
              projectId: c.projectId,
              slug: c.slug,
              name: c.name,
              domain: c.domain,
              boundThreadIds: c.boundThreadIds,
              boundKeywords: c.boundKeywords,
              activeOrgans: c.activeOrgans,
            }),
          ),
          reason,
        ).space
      : wholeSpaceRewriter.getActiveSpace();

    const weightsSha = activeSpace.weightsSha256;
    for (const ctx of this.contexts.values()) {
      const { routed, excluded } = routeStandardsForDeclaration(
        {
          domain: ctx.domain,
          audience: ctx.audience,
          dataClassification: ctx.dataClassification,
          usesLocalAi: ctx.usesLocalAi,
          involvesPayments: ctx.involvesPayments,
        },
        activeSpace.bundle,
      );
      ctx.routedStandards = routed;
      ctx.excludedStandards = excluded;
      ctx.weightSliceSha256 = sha256Hex(`${weightsSha}:${ctx.projectId}:${ctx.boundThreadIds.join(',')}`);
    }
  }

  getAll(): ProjectStudioContext[] {
    return [...this.contexts.values()];
  }

  getById(projectId: string): ProjectStudioContext | undefined {
    return this.contexts.get(projectId);
  }
}

export const projectStudioContexts = new ProjectStudioContextPool({
  seedDefaults: false,
  syncGlobalWeights: false,
});
