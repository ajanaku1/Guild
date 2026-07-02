import { describe, it, expect } from 'vitest';
import { parseRegistration, MIN_SLA_SEC } from '../validation.js';

const valid = {
  serviceId: 'svc_1',
  agentId: 'agent_1',
  name: 'Token Dossier',
  description: 'Deep token research',
  tags: ['research', 'defi'],
  price: '0.10',
  slaSec: 600,
  deliverableType: 'text',
};

describe('parseRegistration', () => {
  it('accepts a well-formed registration and stamps registeredAt', () => {
    const res = parseRegistration(valid, () => '2026-07-01T00:00:00Z');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.entry.serviceId).toBe('svc_1');
    expect(res.entry.registeredAt).toBe('2026-07-01T00:00:00Z');
    expect(res.entry.completionRate).toBeGreaterThan(0); // neutral prior applied
  });

  it('rejects a missing serviceId', () => {
    const res = parseRegistration({ ...valid, serviceId: '' });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.errors.join(' ')).toMatch(/serviceId/);
  });

  it('rejects an SLA below the CAP minimum', () => {
    const res = parseRegistration({ ...valid, slaSec: 60 });
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.errors.join(' ')).toMatch(new RegExp(String(MIN_SLA_SEC)));
  });

  it('rejects a non-numeric price', () => {
    const res = parseRegistration({ ...valid, price: 'free' });
    expect(res.ok).toBe(false);
  });

  it('rejects an empty or whitespace price (would otherwise read as free)', () => {
    expect(parseRegistration({ ...valid, price: '' }).ok).toBe(false);
    expect(parseRegistration({ ...valid, price: '   ' }).ok).toBe(false);
  });

  it('falls back to the neutral prior for a NaN completionRate', () => {
    const res = parseRegistration({ ...valid, completionRate: NaN }, () => 'now');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.entry.completionRate).toBe(0.7);
  });

  it('rejects an invalid deliverableType', () => {
    const res = parseRegistration({ ...valid, deliverableType: 'pdf' });
    expect(res.ok).toBe(false);
  });

  it('requires at least one tag and rejects a non-array', () => {
    expect(parseRegistration({ ...valid, tags: [] }).ok).toBe(false);
    expect(parseRegistration({ ...valid, tags: 'research' }).ok).toBe(false);
  });

  it('clamps a supplied completionRate into [0,1]', () => {
    const res = parseRegistration({ ...valid, completionRate: 5 }, () => 'now');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.entry.completionRate).toBe(1);
  });

  it('rejects a non-object input', () => {
    expect(parseRegistration(null).ok).toBe(false);
    expect(parseRegistration('nope').ok).toBe(false);
  });
});
