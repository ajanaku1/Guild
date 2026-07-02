import { describe, it, expect } from 'vitest';
import { scoreCandidates, DEFAULT_WEIGHTS } from '../scoring.js';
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

describe('scoreCandidates', () => {
  it('ranks the cheapest, most reliable, fastest candidate first', () => {
    const best = entry({ serviceId: 'best', price: '0.05', slaSec: 300, completionRate: 1 });
    const worst = entry({ serviceId: 'worst', price: '0.50', slaSec: 900, completionRate: 0.5 });
    const mid = entry({ serviceId: 'mid', price: '0.20', slaSec: 600, completionRate: 0.8 });

    const ranked = scoreCandidates([worst, mid, best]);

    expect(ranked.map((r) => r.entry.serviceId)).toEqual(['best', 'mid', 'worst']);
    expect(ranked[0]!.score).toBeGreaterThan(ranked[1]!.score);
  });

  it('normalizes each dimension into [0,1] and weights them', () => {
    const cheap = entry({ serviceId: 'cheap', price: '0.00', slaSec: 300, completionRate: 1 });
    const dear = entry({ serviceId: 'dear', price: '1.00', slaSec: 300, completionRate: 1 });

    const ranked = scoreCandidates([cheap, dear]);
    const cheapScored = ranked.find((r) => r.entry.serviceId === 'cheap')!;
    const dearScored = ranked.find((r) => r.entry.serviceId === 'dear')!;

    // Only price differs: cheap gets full price credit, dear gets none.
    expect(cheapScored.breakdown.price).toBeCloseTo(1);
    expect(dearScored.breakdown.price).toBeCloseTo(0);
    expect(cheapScored.score - dearScored.score).toBeCloseTo(DEFAULT_WEIGHTS.price);
  });

  it('gives every candidate a full normalized dimension when the pool is uniform', () => {
    const a = entry({ serviceId: 'a' });
    const b = entry({ serviceId: 'b' });
    const ranked = scoreCandidates([a, b]);
    for (const r of ranked) {
      expect(r.breakdown.price).toBeCloseTo(1);
      expect(r.breakdown.sla).toBeCloseTo(1);
    }
  });

  it('returns an empty array for no candidates', () => {
    expect(scoreCandidates([])).toEqual([]);
  });

  it('treats an unparseable price as the worst price', () => {
    const good = entry({ serviceId: 'good', price: '0.10' });
    const bad = entry({ serviceId: 'bad', price: 'free' });
    const ranked = scoreCandidates([good, bad]);
    expect(ranked[0]!.entry.serviceId).toBe('good');
  });
});
