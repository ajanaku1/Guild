import { toMicro, fromMicro, type ProviderHandler } from '@guild/shared';
import { renderDossier, INLINE_LIMIT_BYTES } from './dossier.js';
import type { OrchestrateInput } from './orchestrate.js';
import type { Dossier } from './types.js';

export type RunFn = (input: OrchestrateInput) => Promise<Dossier>;

/** Uploads a large dossier and returns a download URL (wraps CAP uploadFile/getDownloadURL). */
export type UploadFn = (fileName: string, text: string) => Promise<string>;

export interface HandlerDefaults {
  budgetUsdc: string;
  foremanSlaSec: number;
  maxWorkerSlaSec?: number;
  /** Foreman's margin as a percentage of the order price; that share never enters the spend budget. */
  profitPct?: number;
}

/**
 * Build the Foreman provider handler: parse an order's goal + budget, run the
 * full orchestration, and deliver the rendered dossier. If NOTHING was actually
 * produced — no agent could be found or none delivered — the handler throws, so
 * the provider loop rejects the order and the buyer is refunded on-chain rather
 * than charged for an empty dossier. Partial results still deliver, with the
 * gaps named. Dossiers over the inline limit are uploaded as a download pointer.
 */
export function createDossierHandler(run: RunFn, defaults: HandlerDefaults, upload?: UploadFn): ProviderHandler {
  return async (job) => {
    const input = parseGoal(job.requirements, defaults, job.priceUsdc);
    const dossier = await run(input); // a crash propagates → order rejected → buyer refunded
    if (dossier.findings.length === 0) throw new Error(refundReason(dossier));
    return deliver(renderDossier(dossier), input.goal, upload);
  };
}

/** Reject reason shown to the buyer alongside their refund. */
function refundReason(dossier: Dossier): string {
  const causes = [...new Set(dossier.gaps.map((g) => g.reason))].slice(0, 3).join('; ');
  return `could not staff this goal — refunding. ${causes || 'no subtasks could be fulfilled'}`;
}

/** Inline the dossier, or upload it and return a pointer when it exceeds the inline limit. */
async function deliver(markdown: string, goal: string, upload?: UploadFn): Promise<{ deliverableText: string }> {
  if (upload && Buffer.byteLength(markdown, 'utf8') > INLINE_LIMIT_BYTES) {
    const url = await upload(`dossier-${Date.now()}.md`, markdown);
    return { deliverableText: JSON.stringify({ goal, dossierUrl: url }) };
  }
  return { deliverableText: markdown };
}

/**
 * Accept a plain-string goal or JSON {goal, budget, slaSec}; fall back to tier
 * defaults. The CROO store UI wraps free-text requirements as {"text": "..."},
 * so that shape is unwrapped to the goal too.
 */
function parseGoal(requirements: string, defaults: HandlerDefaults, priceUsdc?: string): OrchestrateInput {
  const tierBudget = spendableBudget(defaults, priceUsdc);
  const parsed = tryJson(requirements);
  if (!parsed) {
    return { goal: requirements, budgetUsdc: tierBudget, foremanSlaSec: defaults.foremanSlaSec };
  }
  const goal = firstNonEmptyString(parsed.goal, parsed.text) ?? requirements;
  const budgetUsdc = clampBudget(parsed.budget, tierBudget);
  const foremanSlaSec = typeof parsed.slaSec === 'number' ? parsed.slaSec : defaults.foremanSlaSec;
  return {
    goal,
    budgetUsdc,
    foremanSlaSec,
    ...(defaults.maxWorkerSlaSec !== undefined ? { maxWorkerSlaSec: defaults.maxWorkerSlaSec } : {}),
  };
}

/**
 * What an order may spend: the buyer's price minus Foreman's profit margin —
 * a $1 order at 20% margin gets a $0.80 budget for workers + Notary, and the
 * $0.20 stays in the purse. Capped at the tier budget; without a known price
 * (client can't look orders up) the tier budget applies as before.
 */
function spendableBudget(defaults: HandlerDefaults, priceUsdc?: string): string {
  if (priceUsdc === undefined || defaults.profitPct === undefined) return defaults.budgetUsdc;
  try {
    const spendable = fromMicro((toMicro(priceUsdc) * BigInt(Math.round((100 - defaults.profitPct) * 100))) / 10_000n);
    return toMicro(spendable) < toMicro(defaults.budgetUsdc) ? spendable : defaults.budgetUsdc;
  } catch {
    return defaults.budgetUsdc;
  }
}

/**
 * A buyer may request a SMALLER budget than the tier's, never a larger one —
 * the budget is Foreman's own purse at risk, not the buyer's money.
 */
function clampBudget(raw: unknown, tierBudget: string): string {
  if (typeof raw !== 'string') return tierBudget;
  try {
    return toMicro(raw) < toMicro(tierBudget) ? raw : tierBudget;
  } catch {
    return tierBudget;
  }
}

function firstNonEmptyString(...values: unknown[]): string | undefined {
  return values.find((v): v is string => typeof v === 'string' && v.trim() !== '');
}

function tryJson(text: string): Record<string, unknown> | null {
  try {
    const raw: unknown = JSON.parse(text);
    return raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

