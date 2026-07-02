import type { ServiceEntry, ServiceRegistration, DiscoverQuery, ScoredEntry } from './types.js';

type FetchLike = typeof fetch;

/** Health payload returned by the Registry's /health endpoint. */
export interface RegistryHealth {
  ok: boolean;
  count: number;
}

/** Turn a discovery query into a URL search string, omitting absent filters. */
function toSearch(query: DiscoverQuery): string {
  const params = new URLSearchParams();
  if (query.tags?.length) params.set('tags', query.tags.join(','));
  if (query.maxPrice !== undefined) params.set('maxPrice', query.maxPrice);
  if (query.maxSlaSec !== undefined) params.set('maxSlaSec', String(query.maxSlaSec));
  if (query.limit !== undefined) params.set('limit', String(query.limit));
  const s = params.toString();
  return s ? `?${s}` : '';
}

/**
 * Client for the Guild Registry — the discovery layer both agents share. Foreman
 * calls `discover()` to assemble its crew; Notary calls `register()` at startup.
 * `fetchImpl` is injectable so callers/tests can supply a stub.
 */
export class RegistryClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;

  constructor(baseUrl: string, fetchImpl: FetchLike = fetch) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.fetchImpl = fetchImpl;
  }

  async register(reg: ServiceRegistration): Promise<ServiceEntry> {
    const res = await this.fetchImpl(`${this.baseUrl}/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(reg),
    });
    const data = await this.readBody(res);
    if (!res.ok) throw registryError('register', res.status, data);
    const entry = field(data, 'entry');
    if (!entry) throw registryError('register', res.status, data, 'response had no entry');
    return entry as ServiceEntry;
  }

  async discover(query: DiscoverQuery): Promise<ScoredEntry[]> {
    const res = await this.fetchImpl(`${this.baseUrl}/discover${toSearch(query)}`);
    const data = await this.readBody(res);
    if (!res.ok) throw registryError('discover', res.status, data);
    const results = field(data, 'results');
    if (!Array.isArray(results)) throw registryError('discover', res.status, data, 'response had no results array');
    return results as ScoredEntry[];
  }

  async health(): Promise<RegistryHealth> {
    const res = await this.fetchImpl(`${this.baseUrl}/health`);
    const data = await this.readBody(res);
    if (!res.ok) throw registryError('health', res.status, data);
    if (typeof field(data, 'ok') !== 'boolean') throw registryError('health', res.status, data, 'malformed health body');
    return data as RegistryHealth;
  }

  private async readBody(res: Response): Promise<unknown> {
    const text = await res.text();
    if (!text) return null;
    try {
      return JSON.parse(text);
    } catch {
      return { error: text };
    }
  }
}

/** Safely read a property from an unknown JSON body. */
function field(data: unknown, key: string): unknown {
  return data && typeof data === 'object' ? (data as Record<string, unknown>)[key] : undefined;
}

function registryError(op: string, status: number, data: unknown, override?: string): Error {
  const detail = override ?? describe(data);
  return new Error(`registry ${op} failed (${status}): ${detail}`);
}

/** Render an error body into a message, tolerating string/array/object `errors`. */
function describe(data: unknown): string {
  const errors = field(data, 'errors');
  if (Array.isArray(errors)) return errors.join('; ');
  if (typeof errors === 'string') return errors;
  return JSON.stringify(data);
}
