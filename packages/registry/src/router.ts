import { parseRegistration, rankMatches, parseNonNegative, type DiscoverQuery } from '@guild/shared';
import type { ServiceStore } from './store.js';

export interface RouteResponse {
  status: number;
  body: unknown;
}

export interface Router {
  handle(method: string, url: string, body: unknown): Promise<RouteResponse>;
}

type Clock = () => string;

/** Build the discovery query from a parsed query string. */
function toQuery(params: URLSearchParams): DiscoverQuery {
  const tags = params.get('tags');
  const maxPrice = params.get('maxPrice');
  const maxSlaSec = parseNonNegative(params.get('maxSlaSec'));
  const limit = parseNonNegative(params.get('limit'));
  const tagList = tags ? tags.split(',').map((t) => t.trim()).filter(Boolean) : [];
  return {
    ...(tagList.length ? { tags: tagList } : {}),
    ...(maxPrice ? { maxPrice } : {}),
    ...(maxSlaSec !== undefined ? { maxSlaSec } : {}),
    ...(limit !== undefined ? { limit: Math.floor(limit) } : {}),
  };
}

async function register(store: ServiceStore, body: unknown, now: Clock): Promise<RouteResponse> {
  const result = parseRegistration(body, now);
  if (!result.ok) return { status: 400, body: { errors: result.errors } };
  store.upsert(result.entry);
  await store.save();
  return { status: 201, body: { entry: result.entry } };
}

function discover(store: ServiceStore, search: string): RouteResponse {
  const query = toQuery(new URLSearchParams(search));
  return { status: 200, body: { results: rankMatches(store.all(), query) } };
}

/**
 * Pure request router for the Guild Registry. Kept transport-agnostic so it can
 * be unit-tested without binding a port; `server.ts` wraps it in node http.
 */
export function createRouter(store: ServiceStore, now: Clock = () => new Date().toISOString()): Router {
  return {
    async handle(method, url, body): Promise<RouteResponse> {
      const [path, search = ''] = url.split('?');
      if (path === '/health') {
        return method === 'GET'
          ? { status: 200, body: { ok: true, count: store.all().length } }
          : methodNotAllowed();
      }
      if (path === '/services') {
        return method === 'GET' ? { status: 200, body: { entries: store.all() } } : methodNotAllowed();
      }
      if (path === '/register') {
        return method === 'POST' ? register(store, body, now) : methodNotAllowed();
      }
      if (path === '/discover') {
        return method === 'GET' ? discover(store, search) : methodNotAllowed();
      }
      return { status: 404, body: { error: `no route for ${path}` } };
    },
  };
}

function methodNotAllowed(): RouteResponse {
  return { status: 405, body: { error: 'method not allowed' } };
}
