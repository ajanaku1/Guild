import type { ServiceEntry, ScoredEntry, ScoreWeights } from './types.js';
import { clamp01, parsePrice } from './util.js';

/**
 * Reverse-auction weights: cheaper and more reliable dominate, speed breaks ties.
 * Chosen so a buyer favors price/reliability while still rewarding tight SLAs.
 */
export const DEFAULT_WEIGHTS: ScoreWeights = { price: 0.4, completion: 0.4, sla: 0.2 };

/** Normalize a value into [0,1] where *lower is better* (min → 1, max → 0). */
function normalizeLowerBetter(value: number, min: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(min) || !Number.isFinite(max)) return 0;
  if (max === min) return 1;
  return (max - value) / (max - min);
}

/**
 * Score and rank candidates by the reverse auction: price × completion% × SLA.
 * Price and SLA are normalized across the pool (lower is better); completionRate
 * is already in [0,1]. Returns entries sorted by descending score.
 */
export function scoreCandidates(
  entries: ServiceEntry[],
  weights: ScoreWeights = DEFAULT_WEIGHTS,
): ScoredEntry[] {
  if (entries.length === 0) return [];

  const prices = entries.map((e) => parsePrice(e.price));
  const finitePrices = prices.filter(Number.isFinite);
  const minPrice = finitePrices.length ? Math.min(...finitePrices) : 0;
  const maxPrice = finitePrices.length ? Math.max(...finitePrices) : 0;
  const slas = entries.map((e) => e.slaSec);
  const minSla = Math.min(...slas);
  const maxSla = Math.max(...slas);

  const scored = entries.map((entry, i): ScoredEntry => {
    const breakdown = {
      price: normalizeLowerBetter(prices[i]!, minPrice, maxPrice),
      completion: clamp01(entry.completionRate),
      sla: normalizeLowerBetter(entry.slaSec, minSla, maxSla),
    };
    const score =
      weights.price * breakdown.price +
      weights.completion * breakdown.completion +
      weights.sla * breakdown.sla;
    return { entry, score, breakdown };
  });

  return scored.sort((a, b) => b.score - a.score);
}
