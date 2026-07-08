import { SpendGuard, toMicro, fromMicro, extractJson, isTransientNetworkError, type LlmClient, type DiscoverQuery, type ScoredEntry, type HireResult } from '@guild/shared';
import { planGoal } from './plan.js';
import { planSlaCascade, hireTimeoutMs, verifyTimeoutMs, workerTimeoutMs, type SlaCascade } from './sla.js';
import { BLACKLIST_THRESHOLD, type ReputationTracker } from './reputation.js';
import type { Dossier, Finding, Gap, NotaryVerdict, Subtask } from './types.js';

/** A hire call: negotiate → pay → deliver against one service, returning its delivery. */
export type HireFn = (serviceId: string, requirements: string, opts?: { timeoutMs?: number }) => Promise<HireResult>;

export interface OrchestrateDeps {
  registry: { discover(query: DiscoverQuery): Promise<ScoredEntry[]> };
  hire: HireFn;
  llm: LlmClient;
  /** The Guild Registry serviceId for Notary, so Foreman routes each result through it. */
  notaryServiceId: string;
  /** Foreman's own serviceId, excluded from hiring so live discovery can't make it subcontract itself. */
  foremanServiceId?: string;
  /** Notary's flat price, reserved against the budget for each verification leg (ignored when notaryFeePct is set). */
  notaryPriceUsdc: string;
  /** Notary's fee as a percentage of the worker's fee (e.g. 10 → each verification reserves 10% of that worker's price). */
  notaryFeePct?: number;
  /** Current USDC purse balance, read pre-flight before each reservation. */
  getPurseBalance: () => Promise<string>;
  /** Delivery track record: blacklisted services are never hired; failures strike, successes clear. */
  reputation?: ReputationTracker;
}

export interface OrchestrateInput {
  goal: string;
  budgetUsdc: string;
  foremanSlaSec: number;
  /** Only hire workers whose committed SLA is at most this many seconds (tightens the cascade window). */
  maxWorkerSlaSec?: number;
}

/**
 * Run the full journey: plan → scout the whole crew via discovery (no spending)
 * → select the best-scoring affordable crew (each hire budgeted as worker price
 * plus its Notary allowance) → subcontract the selected agents in parallel under
 * the spend guard → verify each via Notary → synthesize one dossier. Subtasks
 * that don't fit the budget are dropped up front as noted gaps — the budget goes
 * to the strongest candidates instead of whichever subtask reserved first.
 */
export async function orchestrate(deps: OrchestrateDeps, input: OrchestrateInput): Promise<Dossier> {
  const plan = await planGoal(deps.llm, input.goal, input.budgetUsdc);
  const cascade = planSlaCascade(input.foremanSlaSec);
  const guard = SpendGuard.fromUsdc(input.budgetUsdc);
  const claimed = new Set<string>();
  const maxWorkerSlaSec = Math.min(cascade.workerTimeoutSec, input.maxWorkerSlaSec ?? cascade.workerTimeoutSec);
  const fairShareUsdc = fromMicro(toMicro(input.budgetUsdc) / BigInt(plan.subtasks.length));
  const state: RunState = { guard, cascade, claimed, maxWorkerSlaSec, fairShareUsdc };

  const scouted = await Promise.all(plan.subtasks.map((subtask) => scout(deps, state, subtask)));
  const { selected, gaps: droppedGaps } = selectCrew(scouted, input.budgetUsdc, (price) => notaryReserveFor(deps, price));

  const results = await Promise.all(selected.map((assignment) => fulfill(deps, state, assignment)));
  const findings = results.flatMap((r) => (r.finding ? [r.finding] : []));
  const gaps = [...results.flatMap((r) => (r.gap ? [r.gap] : [])), ...droppedGaps];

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
  /** Effective cap on a hired worker's committed SLA (cascade window ∧ configured cap). */
  maxWorkerSlaSec: number;
  /** Per-hire price cap: budget ÷ subtask count, so one worker can't eat the whole order budget. */
  fairShareUsdc: string;
}

/** One subtask paired with the discovery winner claimed for it (absent → the reason why). */
interface Scouted {
  subtask: Subtask;
  winner?: ScoredEntry;
  reason?: string;
}

interface Assignment {
  subtask: Subtask;
  winner: ScoredEntry;
}

/** Discover and claim the best candidate for one subtask; spends nothing. */
async function scout(deps: OrchestrateDeps, state: RunState, subtask: Subtask): Promise<Scouted> {
  try {
    const winner = await findCandidate(deps, state, subtask);
    return winner ? { subtask, winner } : { subtask, reason: 'no eligible candidate discovered' };
  } catch (err) {
    return { subtask, reason: `discovery failed: ${message(err)}` };
  }
}

/** Discover and claim the top eligible candidate for a subtask (throws on discovery failure). */
async function findCandidate(deps: OrchestrateDeps, state: RunState, subtask: Subtask): Promise<ScoredEntry | undefined> {
  const maxPrice = minUsdc(state.guard.remainingUsdc(), state.fairShareUsdc);
  const candidates = await deps.registry.discover({
    tags: subtask.tags,
    maxSlaSec: state.maxWorkerSlaSec,
    maxPrice,
  });
  const vetted = await vetCandidates(deps.llm, subtask, candidates);
  const winner = claimWinner(vetted, state.claimed, [deps.notaryServiceId, deps.foremanServiceId], deps.reputation);
  console.info(
    `scout "${subtask.description.slice(0, 60)}" tags=[${subtask.tags.join(',')}] maxPrice=${maxPrice}: ` +
      `${candidates.length} discovered, ${vetted.length} vetted, winner=${winner ? `${winner.entry.name} (${winner.entry.serviceId})` : 'none'}`,
  );
  return winner;
}

/** How many top-ranked candidates are shown to the vetting LLM per subtask. */
const VET_POOL_SIZE = 10;

const VET_SYSTEM =
  'You are a general contractor screening subcontractor listings for one subtask. The work request ' +
  'each hire receives is PLAIN ENGLISH free text — nothing else. Return the serviceIds of candidates ' +
  'that can plausibly fulfill the subtask from that text alone. EXCLUDE services whose listing implies ' +
  'they need specific structured inputs the subtask does not supply (e.g. a GitHub PR or repo, a ' +
  'dependency manifest, an order ID, a contract or wallet address not named in the subtask) and ' +
  'services whose specialty is unrelated to the subtask. ' +
  'Reply with ONLY JSON: {"eligible":["serviceId", ...]}.';

/**
 * LLM-screen the ranked candidates: keyword search happily surfaces cheap
 * services that can't actually do the work (wrong specialty, or they demand a
 * structured input Foreman doesn't have), and the reverse auction then ranks
 * them first on price. Auction order is preserved among the survivors. An empty
 * verdict is honored (nobody can do it); an LLM failure falls back to unvetted.
 */
async function vetCandidates(llm: LlmClient, subtask: Subtask, candidates: ScoredEntry[]): Promise<ScoredEntry[]> {
  const pool = candidates.slice(0, VET_POOL_SIZE);
  if (pool.length === 0) return pool;
  const listings = pool.map((c) => ({ serviceId: c.entry.serviceId, name: c.entry.name, description: c.entry.description }));
  const prompt = `SUBTASK: ${subtask.description}\nDELIVERABLE SPEC: ${subtask.spec}\n\nCANDIDATES:\n${JSON.stringify(listings, null, 2)}`;
  try {
    const eligible = parseEligible(await llm.complete(prompt, { system: VET_SYSTEM }));
    return eligible ? pool.filter((c) => eligible.has(c.entry.serviceId)) : candidates;
  } catch {
    return candidates; // vetting unavailable — the auction order is better than staffing nothing
  }
}

/** Parse the vet verdict's serviceId set; null when the reply isn't the expected shape. */
function parseEligible(text: string): Set<string> | null {
  const raw = extractJson(text);
  if (!raw || typeof raw !== 'object') return null;
  const list = (raw as { eligible?: unknown }).eligible;
  if (!Array.isArray(list)) return null;
  return new Set(list.filter((id): id is string => typeof id === 'string'));
}

/**
 * Pick the crew the budget can actually afford: best auction score first, each
 * hire costed as worker price + its Notary verification allowance. Subtasks
 * that don't fit (or found no candidate) become gaps before any money moves.
 */
function selectCrew(
  scouted: Scouted[],
  budgetUsdc: string,
  notaryReserve: (workerPrice: string) => string,
): { selected: Assignment[]; gaps: Gap[] } {
  const selected: Assignment[] = [];
  const gaps: Gap[] = [];
  const budget = toMicro(budgetUsdc);
  let committed = 0n;

  const ranked = [...scouted].sort((a, b) => (b.winner?.score ?? -1) - (a.winner?.score ?? -1));
  for (const { subtask, winner, reason } of ranked) {
    if (!winner) {
      gaps.push(gap(subtask, reason ?? 'no eligible candidate discovered'));
      continue;
    }
    const cost = toMicro(winner.entry.price) + toMicro(notaryReserve(winner.entry.price));
    if (committed + cost > budget) {
      gaps.push(gap(subtask, `budget: dropped to fit order budget (worker ${winner.entry.price} + notary allowance ${notaryReserve(winner.entry.price)} exceeds the ${fromMicro(budget - committed)} remaining)`));
      continue;
    }
    committed += cost;
    selected.push({ subtask, winner });
  }
  return { selected, gaps };
}

/** Notary's verification allowance for one worker: percentage of the worker's fee, or the flat price. */
function notaryReserveFor(deps: OrchestrateDeps, workerPriceUsdc: string): string {
  if (deps.notaryFeePct === undefined) return deps.notaryPriceUsdc;
  const basisPoints = BigInt(Math.round(deps.notaryFeePct * 100));
  return fromMicro((toMicro(workerPriceUsdc) * basisPoints) / 10_000n);
}

/** Max hire attempts per subtask: the scouted winner plus replacements re-scouted after failed hires. */
export const MAX_HIRE_ATTEMPTS = 3;

/**
 * Fulfill one selected assignment end-to-end, or return a gap explaining why it
 * couldn't be. A failed hire strikes the service and retries with the next
 * eligible candidate, bounded by MAX_HIRE_ATTEMPTS and by the cascade's worker
 * window so retries can't push Foreman past its own SLA.
 */
async function fulfill(deps: OrchestrateDeps, state: RunState, { subtask, winner }: Assignment): Promise<{ finding?: Finding; gap?: Gap }> {
  const deadline = Date.now() + workerTimeoutMs(state.cascade);
  const reasons: string[] = [];
  let candidate = winner;
  for (let attempt = 1; ; attempt++) {
    const outcome = await attemptHire(deps, state, subtask, candidate, deadline - Date.now());
    if (outcome.finding) return { finding: outcome.finding };
    reasons.push(outcome.reason);
    if (!outcome.retryable || attempt >= MAX_HIRE_ATTEMPTS) break;
    if (deadline - Date.now() <= 0) {
      reasons.push('worker time window exhausted');
      break;
    }
    const replacement = await findCandidate(deps, state, subtask).catch(() => undefined);
    if (!replacement) {
      reasons.push('no replacement candidate discovered');
      break;
    }
    candidate = replacement;
  }
  return { gap: gap(subtask, reasons.join('; ')) };
}

type AttemptOutcome = { finding: Finding; reason?: never } | { finding?: never; reason: string; retryable: boolean };

/** One hire attempt against one candidate: purse check → reserve → hire → verify via Notary. */
async function attemptHire(deps: OrchestrateDeps, state: RunState, subtask: Subtask, winner: ScoredEntry, windowMs: number): Promise<AttemptOutcome> {
  let purse: string;
  try {
    purse = await deps.getPurseBalance();
  } catch (err) {
    return { reason: `purse check failed: ${message(err)}`, retryable: false };
  }
  const reservation = state.guard.reserve(winner.entry.price, purse);
  if (!reservation.ok) return { reason: `budget: ${reservation.reason}`, retryable: false };

  let result: HireResult;
  try {
    const timeoutMs = Math.min(hireTimeoutMs(state.cascade, winner.entry.slaSec), Math.max(windowMs, 0));
    result = await deps.hire(winner.entry.serviceId, workerRequirements(subtask), { timeoutMs });
  } catch (err) {
    state.guard.release(winner.entry.price); // no payment happened; return the reservation
    // A transient network error is Foreman's own connectivity, not the worker's fault — no strike.
    const strike = isTransientNetworkError(err) ? '' : strikeNote(deps, winner.entry.serviceId);
    return { reason: `subcontract failed: ${message(err)}${strike}`, retryable: true };
  }
  deps.reputation?.recordSuccess(winner.entry.serviceId);
  const verification = await verifyWithNotary(deps, { state, subtask, winner, result, purse });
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

function minUsdc(a: string, b: string): string {
  return toMicro(a) <= toMicro(b) ? a : b;
}

/** CROO requires requirements to be valid JSON; the store convention for free text is {"text": ...}. */
function workerRequirements(subtask: Subtask): string {
  return JSON.stringify({ text: `${subtask.description}\n\nDeliverable must include: ${subtask.spec}` });
}

/** Pick the top-ranked candidate not already claimed, blacklisted, Notary, or Foreman itself; claim it atomically. */
function claimWinner(
  candidates: ScoredEntry[],
  claimed: Set<string>,
  excluded: (string | undefined)[],
  reputation?: ReputationTracker,
): ScoredEntry | undefined {
  for (const candidate of candidates) {
    const id = candidate.entry.serviceId;
    if (excluded.includes(id) || claimed.has(id) || reputation?.isBlacklisted(id)) continue;
    claimed.add(id);
    return candidate;
  }
  return undefined;
}

/** Record the delivery strike and describe it for the gap note. */
function strikeNote(deps: OrchestrateDeps, serviceId: string): string {
  if (!deps.reputation) return '';
  const record = deps.reputation.recordFailure(serviceId);
  const suffix = record.blacklisted ? ' — service blacklisted' : `/${BLACKLIST_THRESHOLD}`;
  return ` (strike ${record.consecutiveFailures}${suffix})`;
}

/** Total hire attempts against the Notary per finding (transient network failures only). */
const MAX_VERIFY_ATTEMPTS = 2;
/** Pause before re-hiring a provider whose socket was offline (its reconnect backoff is ~30s). */
const PROVIDER_RECONNECT_WAIT_MS = 45_000;

interface VerifyContext {
  state: RunState;
  subtask: Subtask;
  winner: ScoredEntry;
  result: HireResult;
  purse: string;
}

/** Route a sub-deliverable through Notary (a paid, budgeted leg); null verdict if it can't be obtained. */
async function verifyWithNotary(deps: OrchestrateDeps, ctx: VerifyContext): Promise<{ verdict: NotaryVerdict | null; txHash: string }> {
  const reserveUsdc = notaryReserveFor(deps, ctx.winner.entry.price);
  const reservation = ctx.state.guard.reserve(reserveUsdc, ctx.purse);
  if (!reservation.ok) return { verdict: null, txHash: '' };

  const requirements = JSON.stringify({
    deliverable: ctx.result.deliverableText,
    spec: ctx.subtask.spec,
    deliverable_hash: ctx.result.contentHash,
  });
  const deadline = Date.now() + verifyTimeoutMs(ctx.state.cascade);
  for (let attempt = 1; ; attempt++) {
    try {
      const timeoutMs = Math.max(deadline - Date.now(), 0);
      const verification = await deps.hire(deps.notaryServiceId, requirements, { timeoutMs });
      return { verdict: parseVerdict(verification.deliverableText), txHash: verification.payTxHash };
    } catch (err) {
      // Retry within the verify window when the failure was Foreman's own connectivity,
      // or the Notary's socket was momentarily offline (CROO refuses negotiations then).
      const providerOffline = /PROVIDER_NOT_ACCEPTING_ORDERS/.test(message(err));
      if (attempt < MAX_VERIFY_ATTEMPTS && (isTransientNetworkError(err) || providerOffline) && deadline - Date.now() > 0) {
        if (providerOffline) await new Promise((r) => setTimeout(r, PROVIDER_RECONNECT_WAIT_MS));
        continue;
      }
      ctx.state.guard.release(reserveUsdc); // verification never paid
      console.error(`notary verification failed for ${ctx.winner.entry.serviceId}'s deliverable (finding stays unverified): ${message(err)}`);
      return { verdict: null, txHash: '' };
    }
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
