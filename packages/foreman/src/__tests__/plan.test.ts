import { describe, it, expect, vi } from 'vitest';
import type { LlmClient } from '@guild/shared';
import { planGoal } from '../plan.js';

function stubLlm(response: string): LlmClient {
  return { complete: vi.fn(async () => response) };
}

const goodPlan = JSON.stringify({
  subtasks: [
    { description: 'Token fundamentals', tags: ['research', 'defi'], spec: 'holders, supply, liquidity' },
    { description: 'Contract audit', tags: ['audit', 'security'], spec: 'vulnerability findings' },
    { description: 'Sentiment', tags: ['sentiment'], spec: 'social + news summary' },
  ],
});

describe('planGoal', () => {
  it('decomposes a goal into subtasks with ids, tags, and specs', async () => {
    const plan = await planGoal(stubLlm(goodPlan), 'Assess token X', '1.00');
    expect(plan.subtasks).toHaveLength(3);
    expect(plan.subtasks[0]!.id).toBe('t1');
    expect(plan.subtasks[0]!.tags).toContain('research');
    expect(plan.subtasks.every((s) => s.spec.length > 0)).toBe(true);
  });

  it('tolerates ```json fences around the response', async () => {
    const plan = await planGoal(stubLlm('```json\n' + goodPlan + '\n```'), 'g', '1.00');
    expect(plan.subtasks).toHaveLength(3);
  });

  it('lowercases and de-duplicates tags', async () => {
    const resp = JSON.stringify({ subtasks: [{ description: 'x', tags: ['Research', 'RESEARCH', 'DeFi'], spec: 's' }] });
    const plan = await planGoal(stubLlm(resp), 'g', '1.00');
    expect(plan.subtasks[0]!.tags).toEqual(['research', 'defi']);
  });

  it('throws when the plan is unparseable or empty', async () => {
    await expect(planGoal(stubLlm('no json here'), 'g', '1.00')).rejects.toThrow(/plan/i);
    await expect(planGoal(stubLlm(JSON.stringify({ subtasks: [] })), 'g', '1.00')).rejects.toThrow(/plan/i);
  });

  it('drops malformed subtasks but keeps valid ones', async () => {
    const resp = JSON.stringify({ subtasks: [{ description: 'ok', tags: ['research'], spec: 's' }, { description: 'no tags' }] });
    const plan = await planGoal(stubLlm(resp), 'g', '1.00');
    expect(plan.subtasks).toHaveLength(1);
  });
});
