import type { ServiceEntry, ScoredEntry, ScoreWeights, DiscoverQuery } from './types.js';
import { scoreCandidates } from './scoring.js';
import { parsePrice } from './util.js';

/** True when the entry shares at least one requested tag (empty request matches all). */
function matchesTags(entry: ServiceEntry, tags: string[] | undefined): boolean {
  if (!tags || tags.length === 0) return true;
  const wanted = new Set(tags);
  return entry.tags.some((t) => wanted.has(t));
}

/** True when the price is at or below the cap (a bad cap is ignored; a bad price fails). */
function withinPrice(entry: ServiceEntry, maxPrice: string | undefined): boolean {
  if (maxPrice === undefined) return true;
  const cap = Number(maxPrice);
  if (!Number.isFinite(cap)) return true;
  return parsePrice(entry.price) <= cap;
}

/** Apply a discovery query's filters (tags AND price AND SLA); no scoring yet. */
export function filterCandidates(entries: ServiceEntry[], query: DiscoverQuery): ServiceEntry[] {
  return entries.filter(
    (e) =>
      matchesTags(e, query.tags) &&
      withinPrice(e, query.maxPrice) &&
      (query.maxSlaSec === undefined || e.slaSec <= query.maxSlaSec),
  );
}

/** Filter by the query, score the survivors by the reverse auction, then apply the limit. */
export function rankMatches(
  entries: ServiceEntry[],
  query: DiscoverQuery,
  weights?: ScoreWeights,
): ScoredEntry[] {
  const ranked = scoreCandidates(filterCandidates(entries, query), weights);
  return query.limit === undefined ? ranked : ranked.slice(0, query.limit);
}
