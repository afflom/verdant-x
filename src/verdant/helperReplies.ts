/**
 * Composes a helper's thread replies from the helper behavior model (model/helper-behavior.json)
 * and the helper's own state. Every statement in a reply comes from that state, so a reply
 * answers what was asked (HB-2..HB-5) instead of repeating a status template.
 */
import model from '../../model/helper-behavior.json';

export type HelperMessageKind = 'probe' | 'rollcall' | 'question' | 'task';

export interface HelperSelfState {
  prismId: string;
  label: string;
  scopes: readonly string[];
  /** Open work: title and status, newest first. */
  openWork: ReadonlyArray<{ title: string; status: string; threadTitle: string }>;
  threadTitles: readonly string[];
}

const vocab = model.vocabulary;
const scopeStatements = model.scopeStatements as Record<string, string>;

/** The message text with the leading address to this helper removed, lower case. */
export function stripAddress(body: string, label: string): string {
  const lower = body.trim().toLowerCase();
  const tokens = [`@${label.toLowerCase()}`, label.toLowerCase()];
  for (const t of tokens) {
    if (lower.startsWith(t)) return lower.slice(t.length).replace(/^[\s,:;—–-]+/, '').trim();
  }
  return lower;
}

export function classifyHelperMessage(body: string, label: string, isRollcall: boolean): HelperMessageKind {
  if (isRollcall) return 'rollcall';
  const text = stripAddress(body, label).replace(/[.!\s]+$/, '');
  if (vocab.probe.includes(text)) return 'probe';
  if (vocab.questionMarks.some((m) => text.includes(m))) return 'question';
  return 'task';
}

function facetsAsked(text: string): Array<keyof typeof vocab.questionFacets> {
  const out: Array<keyof typeof vocab.questionFacets> = [];
  for (const [facet, terms] of Object.entries(vocab.questionFacets) as Array<[keyof typeof vocab.questionFacets, string[]]>) {
    if (terms.some((t) => text.includes(t))) out.push(facet);
  }
  return out;
}

/** HB-3: what the helper is doing now, or its availability when it has no work. */
export function workLine(state: HelperSelfState): string {
  if (state.openWork.length > 0) {
    const items = state.openWork.slice(0, 3).map((w) => `"${w.title}" (${w.status}, ${w.threadTitle})`);
    return `Working on ${items.join('; ')}${state.openWork.length > 3 ? ` and ${state.openWork.length - 3} more` : ''}.`;
  }
  return `Available for work: I can ${capabilityList(state)}.`;
}

function capabilityList(state: HelperSelfState): string {
  const parts = state.scopes.map((s) => scopeStatements[s]).filter(Boolean);
  if (scopeStatements.verify && !parts.includes(scopeStatements.verify)) parts.push(scopeStatements.verify);
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] ?? 'answer in my threads';
}

function buildLine(): string {
  return `I run verdant-x build ${__VERDANT_X_COMMIT__}.`;
}

function capabilitiesLine(state: HelperSelfState): string {
  return `${model.selfStatement} With the scopes my owner granted (${state.scopes.join(', ') || 'none'}) I can ${capabilityList(state)}.`;
}

/**
 * The body of a reply (HB-2): addressed to the sender by roster label, naming the event it answers.
 * Returns null for a task, which the caller answers from its work tracker.
 */
export function composeHelperReply(params: {
  kind: HelperMessageKind;
  senderLabel: string;
  eventId: string;
  body: string;
  state: HelperSelfState;
}): string {
  const { kind, state } = params;
  const head = `@${params.senderLabel} Re ${params.eventId}:`;
  if (kind === 'probe') return `${head} received.`;
  if (kind === 'rollcall') return `${head} ${state.prismId} (${state.label}). ${workLine(state)}`;
  if (kind === 'question') {
    const text = stripAddress(params.body, state.label);
    const facets = facetsAsked(text);
    if (facets.length === 0) {
      return `${head} I can't answer that from my own state. I can tell you my build, my current work, what I can do and which threads I'm in.`;
    }
    const lines: string[] = [];
    if (facets.includes('work')) lines.push(workLine(state));
    if (facets.includes('build')) lines.push(buildLine());
    if (facets.includes('capabilities')) lines.push(capabilitiesLine(state));
    return `${head} ${lines.join(' ')}`;
  }
  return head;
}

/** HB-2 for a task: acknowledges it with the work item that now tracks it. */
export function composeTaskReply(params: {
  senderLabel: string;
  eventId: string;
  workId: string;
  workTitle: string;
  awaitingRefs: readonly string[];
}): string {
  const head = `@${params.senderLabel} Re ${params.eventId}:`;
  const wait = params.awaitingRefs.length > 0
    ? ` To complete it I need a signed source/diff packet for ${params.awaitingRefs.slice(0, 3).join(', ')}.`
    : '';
  return `${head} received; tracking it as ${params.workId}: "${params.workTitle}".${wait}`;
}
