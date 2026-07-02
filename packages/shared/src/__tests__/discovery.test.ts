import { describe, it, expect } from 'vitest';
import { filterCandidates, rankMatches } from '../discovery.js';
import type { ServiceEntry } from '../types.js';

function entry(overrides: Partial<ServiceEntry>): ServiceEntry {
  return {
    serviceId: 'svc',
    agentId: 'agent',
    name: 'n',
    description: 'd',
    tags: ['research'],
    price: '0.10',
    slaSec: 600,
    deliverableType: 'text',
    completionRate: 0.9,
    registeredAt: '2026-07-01T00:00:00Z',
    ...overrides,
  };
}

describe('filterCandidates', () => {
  const pool = [
    entry({ serviceId: 'a', tags: ['research', 'defi'], price: '0.10', slaSec: 600 }),
    entry({ serviceId: 'b', tags: ['audit'], price: '0.50', slaSec: 1200 }),
    entry({ serviceId: 'c', tags: ['research'], price: '0.05', slaSec: 300 }),
  ];

  it('keeps entries sharing at least one requested tag', () => {
    const ids = filterCandidates(pool, { tags: ['research'] }).map((e) => e.serviceId);
    expect(ids.sort()).toEqual(['a', 'c']);
  });

  it('matches everything when no tags are requested', () => {
    expect(filterCandidates(pool, {})).toHaveLength(3);
  });

  it('excludes entries priced above maxPrice', () => {
    const ids = filterCandidates(pool, { maxPrice: '0.10' }).map((e) => e.serviceId);
    expect(ids.sort()).toEqual(['a', 'c']);
  });

  it('excludes entries whose SLA exceeds maxSlaSec', () => {
    const ids = filterCandidates(pool, { maxSlaSec: 600 }).map((e) => e.serviceId);
    expect(ids.sort()).toEqual(['a', 'c']);
  });

  it('combines filters with AND', () => {
    const ids = filterCandidates(pool, { tags: ['research'], maxPrice: '0.06' }).map((e) => e.serviceId);
    expect(ids).toEqual(['c']);
  });
});

describe('rankMatches', () => {
  const pool = [
    entry({ serviceId: 'a', tags: ['research'], price: '0.10', slaSec: 600, completionRate: 0.9 }),
    entry({ serviceId: 'b', tags: ['research'], price: '0.50', slaSec: 1200, completionRate: 0.5 }),
    entry({ serviceId: 'c', tags: ['research'], price: '0.05', slaSec: 300, completionRate: 1 }),
  ];

  it('filters then scores then ranks', () => {
    const ranked = rankMatches(pool, { tags: ['research'] });
    expect(ranked[0]!.entry.serviceId).toBe('c');
  });

  it('respects the result limit', () => {
    expect(rankMatches(pool, { tags: ['research'], limit: 2 })).toHaveLength(2);
  });
});
