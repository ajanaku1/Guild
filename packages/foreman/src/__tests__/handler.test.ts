import { describe, it, expect, vi } from 'vitest';
import { createDossierHandler, type RunFn } from '../handler.js';
import type { Dossier } from '../types.js';
import type { OrchestrateInput } from '../orchestrate.js';

const defaults = { budgetUsdc: '1.00', foremanSlaSec: 3600 };

function dossierFor(goal: string): Dossier {
  return { goal, summary: 's', findings: [], gaps: [], totalSpentUsdc: '0.000000', receipts: [] };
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

  it('delivers an error dossier (does not throw) when the run fails', async () => {
    const run: RunFn = vi.fn(async () => { throw new Error('planning failed'); });
    const handler = createDossierHandler(run, defaults);
    const result = await handler(job('x'));
    expect(result.deliverableText).toMatch(/could not be completed|planning failed/i);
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
