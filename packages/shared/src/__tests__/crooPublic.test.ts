import { describe, it, expect, vi } from 'vitest';
import { CrooPublicClient } from '../crooPublic.js';
import { NEUTRAL_COMPLETION_PRIOR, MIN_SLA_SEC } from '../validation.js';

function storeService(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    serviceId: 'svc-1',
    agentId: 'agent-1',
    name: 'Smart Contract Audit',
    subtitle: 'Full security audit report',
    price: '100000',
    slaMinutes: 30,
    ...overrides,
  };
}

function fetchReturning(services: unknown[], status = 200): typeof fetch {
  return vi.fn(async () =>
    new Response(JSON.stringify({ services, total: String(services.length) }), { status }),
  ) as unknown as typeof fetch;
}

describe('CrooPublicClient.searchServices', () => {
  it('maps store items to ServiceEntry: micro-USDC price, slaMinutes→sec, query tags, neutral prior', async () => {
    const client = new CrooPublicClient('https://api.example', fetchReturning([storeService()]));
    const [entry] = await client.searchServices(['audit', 'security']);
    expect(entry).toBeDefined();
    expect(entry!.serviceId).toBe('svc-1');
    expect(entry!.price).toBe('0.100000');
    expect(entry!.slaSec).toBe(1800);
    expect(entry!.tags).toEqual(['audit', 'security']);
    expect(entry!.description).toBe('Full security audit report');
    expect(entry!.completionRate).toBe(NEUTRAL_COMPLETION_PRIOR);
  });

  it('clamps a below-minimum SLA up to the CAP floor and defaults a missing one', async () => {
    const fetchImpl = fetchReturning([
      storeService({ serviceId: 'fast', slaMinutes: 1 }),
      storeService({ serviceId: 'unset', slaMinutes: undefined }),
    ]);
    const entries = await new CrooPublicClient('https://api.example', fetchImpl).searchServices(['x']);
    expect(entries.find((e) => e.serviceId === 'fast')!.slaSec).toBe(MIN_SLA_SEC);
    expect(entries.find((e) => e.serviceId === 'unset')!.slaSec).toBe(1800);
  });

  it('drops malformed items (missing serviceId, non-integer price) instead of failing the batch', async () => {
    const fetchImpl = fetchReturning([
      storeService(),
      storeService({ serviceId: undefined }),
      storeService({ serviceId: 'bad-price', price: '0.10' }),
      'not-an-object',
    ]);
    const entries = await new CrooPublicClient('https://api.example', fetchImpl).searchServices(['x']);
    expect(entries.map((e) => e.serviceId)).toEqual(['svc-1']);
  });

  it('sends the joined keywords as q and skips the request entirely when keywords are empty', async () => {
    const fetchImpl = fetchReturning([]);
    const client = new CrooPublicClient('https://api.example', fetchImpl);
    await client.searchServices(['research', 'defi']);
    const url = (fetchImpl as ReturnType<typeof vi.fn>).mock.calls[0]![0] as string;
    expect(url).toContain('/backend/v1/public/search?');
    expect(url).toContain('q=research+defi');

    expect(await client.searchServices([])).toEqual([]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('throws on a non-OK response so callers can fall back', async () => {
    const client = new CrooPublicClient('https://api.example', fetchReturning([], 503));
    await expect(client.searchServices(['x'])).rejects.toThrow(/503/);
  });
});
