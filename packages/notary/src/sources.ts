import type { SourceReport, Finding } from './types.js';

/** Independent claim corroboration via Tavily search. A claimed source counts as
 * supported when its domain also shows up in an independent search for the
 * deliverable's content — cheap protection against fabricated citations. */

const TAVILY_URL = 'https://api.tavily.com/search';
const MAX_QUERY_LEN = 380; // Tavily rejects very long queries

export type SourceChecker = (sources: string[], deliverable: string) => Promise<SourceReport>;

/** Extract a bare hostname (sans leading www), or '' for a malformed URL. */
export function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

interface TavilyResult {
  url: string;
}

async function tavilySearch(apiKey: string, query: string, fetchImpl: typeof fetch): Promise<TavilyResult[]> {
  const res = await fetchImpl(TAVILY_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ api_key: apiKey, query: query.slice(0, MAX_QUERY_LEN), max_results: 8 }),
  });
  if (!res.ok) throw new Error(`tavily search failed (${res.status})`);
  const data = (await res.json()) as { results?: TavilyResult[] };
  return data.results ?? [];
}

export function createTavilySourceChecker(apiKey: string, fetchImpl: typeof fetch = fetch): SourceChecker {
  return async (sources, deliverable): Promise<SourceReport> => {
    try {
      const results = await tavilySearch(apiKey, deliverable, fetchImpl);
      const corroborated = new Set(results.map((r) => domainOf(r.url)).filter(Boolean));
      return classify(sources, corroborated);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'unknown error';
      return { supported: [], unsupported: sources, findings: [{ severity: 'warn', message: `source cross-check unavailable: ${message}` }] };
    }
  };
}

/** True when two hostnames are the same site, tolerating a sub/parent-domain split. */
function domainMatch(a: string, b: string): boolean {
  return a !== '' && b !== '' && (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`));
}

/** A source is corroborated if any independent-search domain matches its host. */
function isCorroborated(source: string, corroborated: Set<string>): boolean {
  const host = domainOf(source);
  return host !== '' && [...corroborated].some((d) => domainMatch(host, d));
}

/** Split claimed sources into corroborated vs not, emitting a warn per uncorroborated one. */
function classify(sources: string[], corroborated: Set<string>): SourceReport {
  const supported: string[] = [];
  const unsupported: string[] = [];
  const findings: Finding[] = [];
  for (const source of sources) {
    if (isCorroborated(source, corroborated)) {
      supported.push(source);
    } else {
      unsupported.push(source);
      findings.push({ severity: 'warn', message: `claimed source not corroborated by independent search: ${source}` });
    }
  }
  return { supported, unsupported, findings };
}
