/** Shared numeric helpers, canonical so scoring/discovery/validation can't drift. */

/** Clamp into [0,1]; non-finite input (incl. NaN) collapses to 0 (worst). */
export function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

/** True when `s` is a non-empty numeric string denoting a non-negative amount. */
export function isValidPriceString(s: unknown): s is string {
  if (typeof s !== 'string' || s.trim() === '') return false;
  const n = Number(s);
  return Number.isFinite(n) && n >= 0;
}

/**
 * Parse a USDC decimal string for ranking. Anything not a valid non-negative
 * price (empty, whitespace, non-numeric, negative) sorts as worst-case Infinity.
 */
export function parsePrice(s: string): number {
  return isValidPriceString(s) ? Number(s) : Number.POSITIVE_INFINITY;
}

/** Parse a query value as a finite, non-negative number; undefined if absent/invalid. */
export function parseNonNegative(v: string | null | undefined): number | undefined {
  if (v === null || v === undefined) return undefined;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

/** Parse JSON from an LLM response, tolerating ```json fences; null if unparseable. */
export function extractJson(text: string): unknown {
  const cleaned = text.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    return null;
  }
}
