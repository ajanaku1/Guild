import { SpendGuard, extractJson, type LlmClient, type DiscoverQuery, type ScoredEntry, type HireResult } from '@guild/shared';
import { planGoal } from './plan.js';
import { planSlaCascade, workerTimeoutMs, verifyTimeoutMs, type SlaCascade } from './sla.js';
import type { Dossier, Finding, Gap, NotaryVerdict, Subtask } from './types.js';

/** A hire call: negotiate → pay → deliver against one service, returning its delivery. */
export type HireFn = (serviceId: string, requirements: string, opts?: { timeoutMs?: number }) => Promise<HireResult>;

export interface OrchestrateDeps {
  registry: { discover(query: DiscoverQuery): Promise<ScoredEntry[]> };
  hire: HireFn;
  llm: LlmClient;
  /** The Guild Registry serviceId for Notary, so Foreman routes each result through it. */
  notaryServiceId: string;
  /** Notary's flat price, reserved against the budget for each verification leg. */
  notaryPriceUsdc: string;
  /** Current USDC purse balance, read pre-flight before each reservation. */
  getPurseBalance: () => Promise<string>;
}

export interface OrchestrateInput {
  goal: string;
  budgetUsdc: string;
  foremanSlaSec: number;
}

/**
 * Run the full journey: plan → discover+auction via the Registry → subcontract
 * agents in parallel under the spend guard → verify each via Notary → synthesize
 * one dossier. Worker and verification spend both count against the budget. A
 * sub-order that can't be discovered, budgeted, or delivered in time becomes a
 * noted gap; it never crashes the run.
 */
export async function orchestrate(deps: OrchestrateDeps, input: OrchestrateInput): Promise<Dossier> {
  const plan = await planGoal(deps.llm, input.goal, input.budgetUsdc);
  const cascade = planSlaCascade(input.foremanSlaSec);
  const guard = SpendGuard.fromUsdc(input.budgetUsdc);
  const claimed = new Set<string>();

  const results = await Promise.all(
    plan.subtasks.map((subtask) => fulfill(deps, { guard, cascade, claimed }, subtask)),
  );
  const findings = results.flatMap((r) => (r.finding ? [r.finding] : []));
  const gaps = results.flatMap((r) => (r.gap ? [r.gap] : []));

  const summary = await synthesize(deps.llm, input.goal, findings, gaps);
  return {
    goal: input.goal,
    summary,
    findings,
    gaps,
    totalSpentUsdc: guard.spentUsdc(),
    receipts: findings.flatMap((f) => [f.payTxHash, f.notaryTxHash].filter(Boolean)),
  };
}

interface RunState {
  guard: SpendGuard;
  cascade: SlaCascade;
  claimed: Set<string>;
}

/** Fulfill one subtask end-to-end, or return a gap explaining why it couldn't be. */
async function fulfill(deps: OrchestrateDeps, state: RunState, subtask: Subtask): Promise<{ finding?: Finding; gap?: Gap }> {
  const candidates = await deps.registry.discover({
    tags: subtask.tags,
    maxSlaSec: state.cascade.workerTimeoutSec,
    maxPrice: state.guard.remainingUsdc(),
  });
  const winner = claimWinner(candidates, state.claimed, deps.notaryServiceId);
  if (!winner) return { gap: gap(subtask, 'no eligible candidate discovered') };

  let purse: string;
  try {
    purse = await deps.getPurseBalance();
  } catch (err) {
    return { gap: gap(subtask, `purse check failed: ${message(err)}`) };
  }
  const reservation = state.guard.reserve(winner.entry.price, purse);
  if (!reservation.ok) return { gap: gap(subtask, `budget: ${reservation.reason}`) };

  let result: HireResult;
  try {
    result = await deps.hire(winner.entry.serviceId, subtask.description, { timeoutMs: workerTimeoutMs(state.cascade) });
  } catch (err) {
    state.guard.release(winner.entry.price); // no payment happened; return the reservation
    return { gap: gap(subtask, `subcontract failed: ${message(err)}`) };
  }
  const verification = await verifyWithNotary(deps, { state, subtask, result, purse });
  return {
    finding: {
      subtask,
      serviceId: winner.entry.serviceId,
      deliverable: result.deliverableText,
      verdict: verification.verdict,
      payTxHash: result.payTxHash,
      contentHash: result.contentHash,
      notaryTxHash: verification.txHash,
    },
  };
}

/** Pick the top-ranked candidate not already claimed (and never Notary), claiming it atomically. */
function claimWinner(candidates: ScoredEntry[], claimed: Set<string>, notaryServiceId: string): ScoredEntry | undefined {
  for (const candidate of candidates) {
    const id = candidate.entry.serviceId;
    if (id === notaryServiceId || claimed.has(id)) continue;
    claimed.add(id);
    return candidate;
  }
  return undefined;
}

interface VerifyContext {
  state: RunState;
  subtask: Subtask;
  result: HireResult;
  purse: string;
}

/** Route a sub-deliverable through Notary (a paid, budgeted leg); null verdict if it can't be obtained. */
async function verifyWithNotary(deps: OrchestrateDeps, ctx: VerifyContext): Promise<{ verdict: NotaryVerdict | null; txHash: string }> {
  const reservation = ctx.state.guard.reserve(deps.notaryPriceUsdc, ctx.purse);
  if (!reservation.ok) return { verdict: null, txHash: '' };

  const requirements = JSON.stringify({
    deliverable: ctx.result.deliverableText,
    spec: ctx.subtask.spec,
    deliverable_hash: ctx.result.contentHash,
  });
  try {
    const verification = await deps.hire(deps.notaryServiceId, requirements, { timeoutMs: verifyTimeoutMs(ctx.state.cascade) });
    return { verdict: parseVerdict(verification.deliverableText), txHash: verification.payTxHash };
  } catch {
    ctx.state.guard.release(deps.notaryPriceUsdc); // verification never paid
    return { verdict: null, txHash: '' };
  }
}

function parseVerdict(text: string): NotaryVerdict | null {
  const raw = extractJson(text);
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (o.verdict !== 'pass' && o.verdict !== 'warn' && o.verdict !== 'fail') return null;
  return {
    verdict: o.verdict,
    confidence: typeof o.confidence === 'number' ? o.confidence : 0,
    hashMatch: o.hashMatch === true,
  };
}

const SYNTH_SYSTEM =
  'You are a general contractor writing the final dossier. Synthesize the verified sub-deliverables ' +
  'into one coherent brief that answers the goal. Note any gaps plainly. Write for a human reader.';

/** Synthesize findings into one dossier summary; falls back to a plain digest on LLM failure. */
async function synthesize(llm: LlmClient, goal: string, findings: Finding[], gaps: Gap[]): Promise<string> {
  const prompt = buildSynthPrompt(goal, findings, gaps);
  try {
    return await llm.complete(prompt, { system: SYNTH_SYSTEM });
  } catch {
    return fallbackSummary(goal, findings, gaps);
  }
}

function buildSynthPrompt(goal: string, findings: Finding[], gaps: Gap[]): string {
  const parts = findings.map((f) => `## ${f.subtask.description} (verdict: ${f.verdict?.verdict ?? 'unverified'})\n${f.deliverable}`);
  const gapNote = gaps.length ? `\n\nGAPS (not completed):\n${gaps.map((g) => `- ${g.subtask.description}: ${g.reason}`).join('\n')}` : '';
  return `GOAL:\n${goal}\n\nVERIFIED SUB-DELIVERABLES:\n${parts.join('\n\n')}${gapNote}`;
}

function fallbackSummary(goal: string, findings: Finding[], gaps: Gap[]): string {
  const done = findings.map((f) => `- ${f.subtask.description}: ${f.verdict?.verdict ?? 'unverified'}`).join('\n');
  const missing = gaps.map((g) => `- ${g.subtask.description}: ${g.reason}`).join('\n');
  return `Dossier for: ${goal}\n\nCompleted:\n${done}\n\nGaps:\n${missing || '- none'}`;
}

function gap(subtask: Subtask, reason: string): Gap {
  return { subtask, reason };
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
