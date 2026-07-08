import { describe, it, expect, vi } from 'vitest';
import { createDossierHandler, type RunFn } from '../handler.js';
import type { Dossier } from '../types.js';
import type { OrchestrateInput } from '../orchestrate.js';

const defaults = { budgetUsdc: '1.00', foremanSlaSec: 3600 };

function dossierFor(goal: string): Dossier {
  return {
    goal,
    summary: 's',
    findings: [
      {
        subtask: { id: 't1', description: 'research', tags: ['research'], spec: 'facts' },
        serviceId: 'svc-1',
        deliverable: 'the findings',
        verdict: null,
        payTxHash: '0xpay',
        contentHash: '0xhash',
        notaryTxHash: '',
      },
    ],
    gaps: [],
    totalSpentUsdc: '0.100000',
    receipts: ['0xpay'],
  };
}

function job(requirements: string) {
  return { orderId: 'o', serviceId: 'token-dossier', requirements };
}

describe('createDossierHandler', () => {
  it('parses a JSON goal + budget and passes them to the run', async () => {
    let captured: OrchestrateInput | undefined;
    const run: RunFn = vi.fn(async (input) => { captured = input; return dossierFor(input.goal); });
    const handler = createDossierHandler(run, defaults);

    const result = await handler(job(JSON.stringify({ goal: 'assess X', budget: '0.60' })));

    expect(captured).toEqual({ goal: 'assess X', budgetUsdc: '0.60', foremanSlaSec: 3600 });
    expect(result.deliverableText).toContain('assess X');
  });

  it('treats a plain-string requirement as the goal and applies default budget/SLA', async () => {
    let captured: OrchestrateInput | undefined;
    const run: RunFn = vi.fn(async (input) => { captured = input; return dossierFor(input.goal); });
    const handler = createDossierHandler(run, defaults);

    await handler(job('just analyze this token'));

    expect(captured).toEqual({ goal: 'just analyze this token', budgetUsdc: '1.00', foremanSlaSec: 3600 });
  });

  it('keeps the profit margin: spend budget = order price minus profit %, capped at the tier budget', async () => {
    const budgets: string[] = [];
    const run: RunFn = vi.fn(async (input) => { budgets.push(input.budgetUsdc); return dossierFor(input.goal); });
    const handler = createDossierHandler(run, { ...defaults, profitPct: 20 });

    await handler({ ...job('research x'), priceUsdc: '1.000000' }); // $1 order → $0.80 spendable
    await handler({ ...job('research x'), priceUsdc: '2.000000' }); // $1.60 spendable → capped at tier $1.00
    await handler(job('research x')); // price unknown → tier budget

    expect(budgets).toEqual(['0.800000', '1.00', '1.00']);
  });

  it('clamps a buyer-supplied budget to the tier budget (never upward)', async () => {
    const budgets: string[] = [];
    const run: RunFn = vi.fn(async (input) => { budgets.push(input.budgetUsdc); return dossierFor(input.goal); });
    const handler = createDossierHandler(run, defaults);

    await handler(job(JSON.stringify({ goal: 'x', budget: '100.00' }))); // over tier → clamped
    await handler(job(JSON.stringify({ goal: 'x', budget: '0.30' }))); // under tier → honored
    await handler(job(JSON.stringify({ goal: 'x', budget: '-5' }))); // invalid → tier default

    expect(budgets).toEqual(['1.00', '0.30', '1.00']);
  });

  it('unwraps the CROO store UI shape {"text": "..."} into the goal', async () => {
    let captured: OrchestrateInput | undefined;
    const run: RunFn = vi.fn(async (input) => { captured = input; return dossierFor(input.goal); });
    const handler = createDossierHandler(run, defaults);

    await handler(job(JSON.stringify({ text: 'research this token for me' })));

    expect(captured).toEqual({ goal: 'research this token for me', budgetUsdc: '1.00', foremanSlaSec: 3600 });
  });

  it('throws (→ order rejected, buyer refunded) when no agent produced anything', async () => {
    const run: RunFn = vi.fn(async (input) => ({
      ...dossierFor(input.goal),
      findings: [],
      gaps: [{ subtask: { id: 't1', description: 'd', tags: ['x'], spec: 's' }, reason: 'no eligible candidate discovered' }],
    }));
    const handler = createDossierHandler(run, defaults);
    await expect(handler(job('x'))).rejects.toThrow(/could not staff this goal — refunding.*no eligible candidate/);
  });

  it('propagates a run crash so the order is rejected instead of settling on an empty dossier', async () => {
    const run: RunFn = vi.fn(async () => { throw new Error('planning failed'); });
    const handler = createDossierHandler(run, defaults);
    await expect(handler(job('x'))).rejects.toThrow(/planning failed/);
  });

  it('uploads and delivers a pointer when the dossier exceeds the inline limit', async () => {
    const big = 'x'.repeat(200_000);
    const run: RunFn = async (input) => ({ ...dossierFor(input.goal), summary: big });
    const upload = vi.fn(async () => 'https://cdn.example/dossier.md');
    const handler = createDossierHandler(run, defaults, upload);

    const result = await handler(job('assess X'));

    expect(upload).toHaveBeenCalledOnce();
    expect(JSON.parse(result.deliverableText)).toMatchObject({ goal: 'assess X', dossierUrl: 'https://cdn.example/dossier.md' });
  });
});
