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

  it('degrades gracefully: a sub-order timeout becomes a noted gap, others still complete', async () => {
    const hire: OrchestrateDeps['hire'] = async (serviceId, requirements) => {
      if (serviceId === 'notary') return delivery(PASS_VERDICT);
      if (serviceId === 'svc-audit') throw new Error('hire timed out for service svc-audit');
      return delivery(`result from ${serviceId}: ${requirements}`);
    };
    const dossier = await orchestrate(baseDeps({ hire }), input);
    expect(dossier.findings).toHaveLength(2);
    expect(dossier.gaps).toHaveLength(1);
    expect(dossier.gaps[0]!.reason).toMatch(/subcontract failed/i);
    // The failed hire's reservation is released, so spend reflects only what paid:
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
});
