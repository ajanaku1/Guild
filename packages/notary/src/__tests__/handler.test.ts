import { describe, it, expect, vi } from 'vitest';
import { computeContentHash, type LlmClient } from '@guild/shared';
import { createVerifyHandler } from '../handler.js';
import type { Verdict } from '../types.js';

const DELIVERABLE = '{"answer":"ok"}';
const HASH = computeContentHash(DELIVERABLE);

function stubLlm(): LlmClient {
  return { complete: vi.fn(async () => JSON.stringify({ refuted: false, confidence: 0.9, findings: [] })) };
}

function job(requirements: string) {
  return { orderId: 'o1', serviceId: 'verify-deliverable', requirements };
}

describe('createVerifyHandler', () => {
  it('accepts snake_case CAP requirements and returns a JSON verdict deliverable', async () => {
    const handler = createVerifyHandler({ llm: stubLlm() });
    const req = JSON.stringify({ deliverable: DELIVERABLE, spec: 'return ok', deliverable_hash: HASH });
    const result = await handler(job(req));
    const verdict = JSON.parse(result.deliverableText) as Verdict;
    expect(verdict.verdict).toBe('pass');
    expect(verdict.hashMatch).toBe(true);
  });

  it('returns a fail verdict (not a throw) for malformed requirements', async () => {
    const handler = createVerifyHandler({ llm: stubLlm() });
    const result = await handler(job('not json'));
    const verdict = JSON.parse(result.deliverableText) as Verdict;
    expect(verdict.verdict).toBe('fail');
    expect(verdict.hashMatch).toBe(false);
  });

  it('returns a fail verdict when required fields are missing', async () => {
    const handler = createVerifyHandler({ llm: stubLlm() });
    const result = await handler(job(JSON.stringify({ deliverable: 'x' })));
    const verdict = JSON.parse(result.deliverableText) as Verdict;
    expect(verdict.verdict).toBe('fail');
  });

  it('settles as a fail verdict (not a throw) when the critique errors after the hash verified', async () => {
    const failingLlm: LlmClient = { complete: vi.fn(async () => { throw new Error('LLM 429'); }) };
    const handler = createVerifyHandler({ llm: failingLlm });
    const req = JSON.stringify({ deliverable: DELIVERABLE, spec: 'return ok', deliverable_hash: HASH });
    const result = await handler(job(req));
    const verdict = JSON.parse(result.deliverableText) as Verdict;
    expect(verdict.verdict).toBe('fail');
    // The hash gate passed before the LLM died — an outage must not read as tampering.
    expect(verdict.hashMatch).toBe(true);
    expect(verdict.findings.some((f) => /critique could not run/i.test(f.message))).toBe(true);
  });
});
