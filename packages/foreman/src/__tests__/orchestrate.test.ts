import { describe, it, expect, vi } from 'vitest';
import type { LlmClient, ScoredEntry, HireResult, DiscoverQuery } from '@guild/shared';
import { orchestrate, type OrchestrateDeps } from '../orchestrate.js';

const PLAN = JSON.stringify({
  subtasks: [
    { description: 'fundamentals', tags: ['research'], spec: 'supply' },
    { description: 'audit', tags: ['audit'], spec: 'vulns' },
    { description: 'sentiment', tags: ['sentiment'], spec: 'mood' },
  ],
});

function scored(serviceId: string, price = '0.10'): ScoredEntry {
  return {
    entry: {
      serviceId, agentId: `${serviceId}-agent`, name: serviceId, description: '', tags: ['x'],
      price, slaSec: 600, deliverableType: 'text', completionRate: 0.9, registeredAt: 'now',
    },
    score: 1,
    breakdown: { price: 1, completion: 0.9, sla: 1 },
  };
}

function delivery(text: string, payTxHash = '0xtx'): HireResult {
  return { orderId: 'o', deliverableText: text, contentHash: '0xabc', payTxHash };
}

const PASS_VERDICT = JSON.stringify({ verdict: 'pass', confidence: 0.9, hashMatch: true });

/** LLM that returns the plan on the first call and pass-verdicts/summary afterward. */
function planThenText(afterPlan: string): LlmClient {
  let call = 0;
  return { complete: vi.fn(async () => (call++ === 0 ? PLAN : afterPlan)) };
}

function baseDeps(overrides: Partial<OrchestrateDeps> = {}): OrchestrateDeps {
  return {
    registry: { discover: async (q: DiscoverQuery) => [scored(`svc-${q.tags?.[0]}`), scored(`alt-${q.tags?.[0]}`)] },
    hire: async (serviceId, requirements) =>
      serviceId === 'notary' ? delivery(PASS_VERDICT, '0xnotary') : delivery(`result from ${serviceId}: ${requirements}`),
    llm: planThenText('final dossier summary'),
    notaryServiceId: 'notary',
    notaryPriceUsdc: '0.05',
    getPurseBalance: async () => '100.00',
    ...overrides,
  };
}

const input = { goal: 'assess token', budgetUsdc: '1.00', foremanSlaSec: 3600 };

describe('orchestrate — full journey', () => {
  it('hires 3 unique counterparties, verifies each via Notary, and synthesizes a dossier', async () => {
    const dossier = await orchestrate(baseDeps(), input);
    expect(dossier.findings).toHaveLength(3);
    expect(dossier.gaps).toHaveLength(0);
    const counterparties = new Set(dossier.findings.map((f) => f.serviceId));
    expect(counterparties.size).toBe(3); // ≥3 unique external agents
    expect(dossier.findings.every((f) => f.verdict?.verdict === 'pass')).toBe(true);
    expect(dossier.summary).toBe('final dossier summary');
    // 3 worker tx + 3 notary tx; spend counts both legs (3 × (0.10 + 0.05)).
    expect(dossier.receipts).toHaveLength(6);
    expect(dossier.totalSpentUsdc).toBe('0.450000');
  });

  it('retries a failed hire with the next eligible candidate and still completes', async () => {
    const hire: OrchestrateDeps['hire'] = async (serviceId, requirements) => {
      if (serviceId === 'notary') return delivery(PASS_VERDICT);
      if (serviceId === 'svc-audit') throw new Error('hire timed out for service svc-audit');
      return delivery(`result from ${serviceId}: ${requirements}`);
    };
    const dossier = await orchestrate(baseDeps({ hire }), input);
    expect(dossier.findings).toHaveLength(3);
    expect(dossier.gaps).toHaveLength(0);
    expect(dossier.findings.map((f) => f.serviceId)).toContain('alt-audit');
    // The failed hire's reservation is released, so spend reflects only what paid:
    // 3 findings × (0.10 worker + 0.05 notary) = 0.45.
    expect(dossier.totalSpentUsdc).toBe('0.450000');
  });

  it('degrades gracefully: when every candidate fails to deliver, the subtask becomes a noted gap', async () => {
    const hire: OrchestrateDeps['hire'] = async (serviceId, requirements) => {
      if (serviceId === 'notary') return delivery(PASS_VERDICT);
      if (serviceId.endsWith('-audit')) throw new Error(`hire timed out for service ${serviceId}`);
      return delivery(`result from ${serviceId}: ${requirements}`);
    };
    const dossier = await orchestrate(baseDeps({ hire }), input);
    expect(dossier.findings).toHaveLength(2);
    expect(dossier.gaps).toHaveLength(1);
    expect(dossier.gaps[0]!.reason).toMatch(/subcontract failed.*svc-audit/i);
    expect(dossier.gaps[0]!.reason).toMatch(/subcontract failed.*alt-audit/i);
    expect(dossier.gaps[0]!.reason).toMatch(/no replacement candidate discovered/i);
    // Both failed reservations are released, so spend reflects only what paid:
    // 2 findings × (0.10 worker + 0.05 notary) = 0.30.
    expect(dossier.totalSpentUsdc).toBe('0.300000');
  });

  it('never exceeds the budget: cheap tier caps how many subcontracts fire', async () => {
    // Budget 0.25, each candidate 0.10 → at most 2 subcontracts fit.
    const dossier = await orchestrate(baseDeps(), { ...input, budgetUsdc: '0.25' });
    expect(dossier.findings.length).toBeLessThanOrEqual(2);
    expect(Number(dossier.totalSpentUsdc)).toBeLessThanOrEqual(0.25);
    expect(dossier.gaps.some((g) => /budget/i.test(g.reason))).toBe(true);
  });

  it('hires the best crew the budget allows, reserving Notary a percentage of each worker fee', async () => {
    // Each worker costs 0.10 + 10% Notary allowance = 0.11/subtask; budget 0.25 fits 2 of 3.
    const dossier = await orchestrate(baseDeps({ notaryFeePct: 10 }), { ...input, budgetUsdc: '0.25' });
    expect(dossier.findings).toHaveLength(2);
    expect(dossier.gaps).toHaveLength(1);
    expect(dossier.gaps[0]!.reason).toMatch(/dropped to fit order budget/);
    expect(dossier.totalSpentUsdc).toBe('0.220000'); // 2 × (0.10 worker + 0.01 notary)
  });

  it('caps each hire at its fair share of the budget (budget ÷ subtasks)', async () => {
    const caps: string[] = [];
    const discover = async (q: DiscoverQuery) => {
      caps.push(q.maxPrice ?? '');
      return [scored(`svc-${q.tags?.[0]}`)];
    };
    await orchestrate(baseDeps({ registry: { discover } }), { ...input, budgetUsdc: '0.90' });
    // 3 subtasks × 0.90 budget → no single worker may cost more than 0.30.
    expect(caps).toEqual(['0.300000', '0.300000', '0.300000']);
  });

  it('records a gap when discovery returns no candidate for a subtask', async () => {
    const discover = async (q: DiscoverQuery) => (q.tags?.[0] === 'audit' ? [] : [scored(`svc-${q.tags?.[0]}`)]);
    const dossier = await orchestrate(baseDeps({ registry: { discover } }), input);
    expect(dossier.gaps.some((g) => /no eligible candidate/i.test(g.reason))).toBe(true);
  });

  it('includes a finding with a null verdict when Notary verification fails', async () => {
    const hire: OrchestrateDeps['hire'] = async (serviceId, requirements) => {
      if (serviceId === 'notary') throw new Error('notary unreachable');
      return delivery(`result from ${serviceId}: ${requirements}`);
    };
    const dossier = await orchestrate(baseDeps({ hire }), input);
    expect(dossier.findings).toHaveLength(3);
    expect(dossier.findings.every((f) => f.verdict === null)).toBe(true);
  });

  it('does not subcontract Notary as a worker even if discovery surfaces it', async () => {
    const discover = async (q: DiscoverQuery) => [scored('notary'), scored(`svc-${q.tags?.[0]}`)];
    const dossier = await orchestrate(baseDeps({ registry: { discover } }), input);
    expect(dossier.findings.every((f) => f.serviceId !== 'notary')).toBe(true);
  });

  it('skips blacklisted services and records strikes/successes on the reputation tracker', async () => {
    const strikes: string[] = [];
    const successes: string[] = [];
    const reputation = {
      isBlacklisted: (id: string) => id === 'banned',
      recordFailure: (id: string) => {
        strikes.push(id);
        return { consecutiveFailures: 1, totalFailures: 1, totalSuccesses: 0, blacklisted: false, updatedAt: '' };
      },
      recordSuccess: (id: string) => void successes.push(id),
    };
    const discover = async (q: DiscoverQuery) => [scored('banned'), scored(`svc-${q.tags?.[0]}`)];
    const hire: OrchestrateDeps['hire'] = async (serviceId, requirements) => {
      if (serviceId === 'notary') return delivery(PASS_VERDICT);
      if (serviceId === 'svc-audit') throw new Error('hire timed out for service svc-audit');
      return delivery(`result from ${serviceId}: ${requirements}`);
    };
    const dossier = await orchestrate(baseDeps({ registry: { discover }, hire, reputation }), input);

    expect(dossier.findings.every((f) => f.serviceId !== 'banned')).toBe(true);
    expect(strikes).toEqual(['svc-audit']);
    // Discovery only offers 'banned' + one eligible service per tag, so the failed
    // audit hire has no replacement and stays a gap carrying its strike note.
    expect(successes.sort()).toEqual(['svc-research', 'svc-sentiment']);
    expect(dossier.gaps[0]!.reason).toMatch(/strike 1\/3/);
    expect(dossier.gaps[0]!.reason).toMatch(/no replacement candidate discovered/i);
  });

  it('vets candidates via LLM: a schema-incompatible cheap winner is skipped for the eligible one', async () => {
    // Vet keeps only the alt-* candidate for each subtask, so the top-ranked svc-* never gets hired.
    const llm: LlmClient = {
      complete: vi.fn(async (prompt: string) => {
        if (prompt.includes('CANDIDATES:')) {
          const alt = /"serviceId":\s*"(alt-[^"]+)"/.exec(prompt);
          return JSON.stringify({ eligible: alt ? [alt[1]] : [] });
        }
        return prompt.includes('VERIFIED SUB-DELIVERABLES') ? 'final dossier summary' : PLAN;
      }),
    };
    const dossier = await orchestrate(baseDeps({ llm }), input);
    expect(dossier.findings).toHaveLength(3);
    expect(dossier.findings.every((f) => f.serviceId.startsWith('alt-'))).toBe(true);
  });

  it('honors an empty vet verdict as no eligible candidate, and falls back unvetted on LLM garbage', async () => {
    // Vet says nobody can do the audit subtask; other vet replies are garbage → unvetted fallback.
    const llm: LlmClient = {
      complete: vi.fn(async (prompt: string) => {
        if (prompt.includes('CANDIDATES:')) {
          return prompt.includes('svc-audit') ? JSON.stringify({ eligible: [] }) : 'not json at all';
        }
        return prompt.includes('VERIFIED SUB-DELIVERABLES') ? 'final dossier summary' : PLAN;
      }),
    };
    const dossier = await orchestrate(baseDeps({ llm }), input);
    expect(dossier.findings).toHaveLength(2);
    expect(dossier.gaps).toHaveLength(1);
    expect(dossier.gaps[0]!.reason).toMatch(/no eligible candidate discovered/i);
  });

  it('never hires itself even if live discovery surfaces its own service', async () => {
    const discover = async (q: DiscoverQuery) => [scored('foreman-self'), scored(`svc-${q.tags?.[0]}`)];
    const dossier = await orchestrate(
      baseDeps({ registry: { discover }, foremanServiceId: 'foreman-self' }),
      input,
    );
    expect(dossier.findings).toHaveLength(3);
    expect(dossier.findings.every((f) => f.serviceId !== 'foreman-self')).toBe(true);
  });
});
