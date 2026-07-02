import { describe, it, expect } from 'vitest';
import { renderDossier } from '../dossier.js';
import type { Dossier } from '../types.js';

const dossier: Dossier = {
  goal: 'Assess token X',
  summary: 'Token X looks solid.',
  findings: [
    {
      subtask: { id: 't1', description: 'fundamentals', tags: ['research'], spec: 'supply' },
      serviceId: 'svc-research', deliverable: '{"supply":"1B"}',
      verdict: { verdict: 'pass', confidence: 0.9, hashMatch: true }, payTxHash: '0xaaa', contentHash: '0xh1',
    },
  ],
  gaps: [{ subtask: { id: 't2', description: 'audit', tags: ['audit'], spec: 'vulns' }, reason: 'no eligible candidate discovered' }],
  totalSpentUsdc: '0.100000',
  receipts: ['0xaaa'],
};

describe('renderDossier', () => {
  it('renders goal, summary, findings with verdicts + tx, gaps, and spend', () => {
    const md = renderDossier(dossier);
    expect(md).toContain('Assess token X');
    expect(md).toContain('Token X looks solid.');
    expect(md).toContain('fundamentals');
    expect(md).toContain('pass');
    expect(md).toContain('0xaaa'); // pay tx receipt
    expect(md).toContain('audit'); // gap
    expect(md).toContain('no eligible candidate discovered');
    expect(md).toContain('0.100000'); // total spent
  });

  it('marks unverified findings clearly', () => {
    const md = renderDossier({ ...dossier, findings: [{ ...dossier.findings[0]!, verdict: null }] });
    expect(md).toMatch(/unverified/i);
  });
});
