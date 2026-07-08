import type { ServiceEntry } from './types.js';
import { MIN_SLA_SEC, NEUTRAL_COMPLETION_PRIOR } from './validation.js';
import { fromMicro } from './spendGuard.js';
import { isTransientNetworkError } from './client.js';

type FetchLike = typeof fetch;

/** Default base URL for CROO's public (unauthenticated) store API. */
export const CROO_PUBLIC_API_URL = 'https://api.croo.network';

/** Delivery window assumed when the store omits/mangles slaMinutes (store default is 30 min). */
const DEFAULT_SLA_SEC = 1800;

/**
 * Client for CROO's UNAUTHENTICATED public store API — the same endpoints the
 * web storefront calls (`/backend/v1/public/*`). The authenticated discovery
 * API is web-session-gated (an agent's SDK key gets 401 NOT_LOGIN), but the
 * public endpoints are open, so agents can discover the live store after all.
 * Foreman merges these results with the Guild Registry to assemble its crew,
 * which lets it hire real CROO agents beyond the self-registered pool.
 */
export class CrooPublicClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;

  constructor(baseUrl: string = CROO_PUBLIC_API_URL, fetchImpl: FetchLike = fetch) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.fetchImpl = fetchImpl;
  }

  /**
   * Keyword-search the public store. Results are stamped with `keywords` as
   * their tags (the store has no tag field) so they pass Guild's tag-filtered
   * discovery for the query that found them. Malformed items are dropped.
   */
  async searchServices(keywords: string[], limit = 10): Promise<ServiceEntry[]> {
    const q = keywords.join(' ').trim();
    if (!q) return [];
    const params = new URLSearchParams({ q, page: '1', page_size: String(limit) });
    const res = await this.fetchWithRetry(`${this.baseUrl}/backend/v1/public/search?${params}`);
    if (!res.ok) throw new Error(`croo public search failed (${res.status})`);
    const body = (await res.json()) as { services?: unknown };
    const items = Array.isArray(body.services) ? body.services : [];
    return items.flatMap((item) => toServiceEntry(item, keywords));
  }

  /**
   * Discovery callers treat a failed search as "no candidates", so a transient
   * network blip here silently empties the crew pool — retry it like the
   * authenticated client retries its reads.
   */
  private async fetchWithRetry(url: string): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.fetchImpl(url, { headers: { accept: 'application/json' } });
      } catch (err) {
        const delay = SEARCH_RETRY_DELAYS_MS[attempt];
        if (delay === undefined || !isTransientNetworkError(err)) throw err;
        await new Promise((r) => setTimeout(r, delay));
      }
    }
  }
}

const SEARCH_RETRY_DELAYS_MS = [1_000, 3_000];

/** Map one raw store item to a Guild ServiceEntry; [] if required fields are missing. */
function toServiceEntry(raw: unknown, tags: string[]): ServiceEntry[] {
  if (!raw || typeof raw !== 'object') return [];
  const s = raw as Record<string, unknown>;
  if (typeof s.serviceId !== 'string' || !s.serviceId) return [];
  const price = microPriceToUsdc(s.price);
  if (price === undefined) return [];
  return [
    {
      serviceId: s.serviceId,
      agentId: typeof s.agentId === 'string' ? s.agentId : '',
      name: typeof s.name === 'string' ? s.name : s.serviceId,
      description: firstString(s.subtitle, s.description) ?? '',
      tags: [...tags],
      price,
      slaSec: slaMinutesToSec(s.slaMinutes),
      deliverableType: 'text',
      requirementsType: 'text',
      completionRate: NEUTRAL_COMPLETION_PRIOR,
      registeredAt: new Date().toISOString(),
    },
  ];
}

/** The store prices in integer micro-USDC (e.g. "100000" = 0.10 USDC). */
function microPriceToUsdc(price: unknown): string | undefined {
  if (typeof price !== 'string' || !/^\d+$/.test(price)) return undefined;
  return fromMicro(BigInt(price));
}

function slaMinutesToSec(slaMinutes: unknown): number {
  if (typeof slaMinutes !== 'number' || !Number.isFinite(slaMinutes) || slaMinutes <= 0) return DEFAULT_SLA_SEC;
  return Math.max(Math.round(slaMinutes * 60), MIN_SLA_SEC);
}

function firstString(...values: unknown[]): string | undefined {
  return values.find((v): v is string => typeof v === 'string' && v.length > 0);
}
