import { describe, it, expect } from 'vitest';
import type { ScoredEntry, ServiceEntry, DiscoverQuery } from '@guild/shared';
import { createCrewDiscovery } from '../crew.js';

function entry(serviceId: string, overrides: Partial<ServiceEntry> = {}): ServiceEntry {
  return {
    serviceId, agentId: `${serviceId}-agent`, name: serviceId, description: '', tags: ['research'],
    price: '0.10', slaSec: 600, deliverableType: 'text', completionRate: 0.9, registeredAt: 'now',
    ...overrides,
  };
}

function scored(e: ServiceEntry): ScoredEntry {
  return { entry: e, score: 1, breakdown: { price: 1, completion: e.completionRate, sla: 1 } };
}

const query: DiscoverQuery = { tags: ['research'], maxPrice: '1.00', maxSlaSec: 3600 };

describe('createCrewDiscovery', () => {
  it('merges Registry and CROO store candidates into one ranked pool', async () => {
    const discover = createCrewDiscovery({
      registry: { discover: async () => [scored(entry('local-1'))] },
      croo: { searchServices: async () => [entry('store-1'), entry('store-2')] },
    });
    const ids = (await discover(query)).map((c) => c.entry.serviceId);
    expect(ids).toHaveLength(3);
    expect(ids).toEqual(expect.arrayContaining(['local-1', 'store-1', 'store-2']));
  });

  it('prefers the Registry entry on a serviceId collision (it carries completion history)', async () => {
    const discover = createCrewDiscovery({
      registry: { discover: async () => [scored(entry('dup', { completionRate: 0.95 }))] },
      croo: { searchServices: async () => [entry('dup', { completionRate: 0.7 })] },
    });
    const [only] = await discover(query);
    expect(only!.entry.completionRate).toBe(0.95);
  });

  it('applies the query price/SLA caps to store candidates', async () => {
    const discover = createCrewDiscovery({
      registry: { discover: async () => [] },
      croo: {
        searchServices: async () => [
          entry('ok'),
          entry('too-pricey', { price: '5.00' }),
          entry('too-slow', { slaSec: 7200 }),
        ],
      },
    });
    const ids = (await discover(query)).map((c) => c.entry.serviceId);
    expect(ids).toEqual(['ok']);
  });

  it('tolerates either source failing and still returns the other pool', async () => {
    const discover = createCrewDiscovery({
      registry: { discover: async () => { throw new Error('registry down'); } },
      croo: { searchServices: async () => [entry('store-1')] },
    });
    expect((await discover(query)).map((c) => c.entry.serviceId)).toEqual(['store-1']);

    const reverse = createCrewDiscovery({
      registry: { discover: async () => [scored(entry('local-1'))] },
      croo: { searchServices: async () => { throw new Error('store down'); } },
    });
    expect((await reverse(query)).map((c) => c.entry.serviceId)).toEqual(['local-1']);
  });

  it('works Registry-only when no store client is configured', async () => {
    const discover = createCrewDiscovery({ registry: { discover: async () => [scored(entry('local-1'))] } });
    expect((await discover(query)).map((c) => c.entry.serviceId)).toEqual(['local-1']);
  });
});
