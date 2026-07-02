import { describe, it, expect, vi } from 'vitest';
import { computeContentHash, type LlmClient } from '@guild/shared';
import { verifyDeliverable } from '../verify.js';
import type { SourceReport } from '../types.js';

const DELIVERABLE = '{"answer":"USDC is a fiat-backed stablecoin","score":95}';
const GOOD_HASH = computeContentHash(DELIVERABLE);
const SPEC = 'Return a JSON object with an answer and a score.';

/** Stub LLM returning a fixed completion, with a spy to assert (non-)invocation. */
function stubLlm(response: string): LlmClient & { spy: ReturnType<typeof vi.fn> } {
  const spy = vi.fn(async () => response);
  return { complete: spy, spy };
}

const passingCritique = JSON.stringify({ refuted: false, confidence: 0.9, findings: [] });

describe('verifyDeliverable — on-chain hash gate (tamper case)', () => {
  it('returns fail WITHOUT calling the LLM when the hash does not match the anchor', async () => {
    const llm = stubLlm(passingCritique);
    const verdict = await verifyDeliverable(
      { deliverable: DELIVERABLE, spec: SPEC, deliverableHash: '0xdeadbeef' },
      { llm },
    );
    expect(verdict.verdict).toBe('fail');
    expect(verdict.hashMatch).toBe(false);
    expect(verdict.reproduced).toBe(false);
    expect(verdict.findings.some((f) => f.severity === 'critical')).toBe(true);
    expect(llm.spy).not.toHaveBeenCalled(); // deterministic gate, no LLM opinion needed
  });

  it('detects a tampered deliverable (content changed after hashing)', async () => {
    const llm = stubLlm(passingCritique);
    const verdict = await verifyDeliverable(
      { deliverable: DELIVERABLE + ' TAMPERED', spec: SPEC, deliverableHash: GOOD_HASH },
      { llm },
    );
    expect(verdict.verdict).toBe('fail');
    expect(verdict.hashMatch).toBe(false);
  });
});

describe('verifyDeliverable — critique + conformance (hash matches)', () => {
  it('passes when the hash matches and the adversarial critique does not refute', async () => {
    const llm = stubLlm(passingCritique);
    const verdict = await verifyDeliverable({ deliverable: DELIVERABLE, spec: SPEC, deliverableHash: GOOD_HASH }, { llm });
    expect(verdict.verdict).toBe('pass');
    expect(verdict.hashMatch).toBe(true);
    expect(verdict.reproduced).toBe(true);
    expect(llm.spy).toHaveBeenCalledOnce();
  });

  it('fails when the critique refutes the deliverable', async () => {
    const llm = stubLlm(JSON.stringify({ refuted: true, confidence: 0.8, findings: [{ severity: 'critical', message: 'does not meet spec' }] }));
    const verdict = await verifyDeliverable({ deliverable: DELIVERABLE, spec: SPEC, deliverableHash: GOOD_HASH }, { llm });
    expect(verdict.verdict).toBe('fail');
  });

  it('warns when the critique surfaces only non-critical findings', async () => {
    const llm = stubLlm(JSON.stringify({ refuted: false, confidence: 0.6, findings: [{ severity: 'warn', message: 'thin sourcing' }] }));
    const verdict = await verifyDeliverable({ deliverable: DELIVERABLE, spec: SPEC, deliverableHash: GOOD_HASH }, { llm });
    expect(verdict.verdict).toBe('warn');
  });

  it('defaults to fail (refute-by-default) when the LLM returns unparseable JSON', async () => {
    const llm = stubLlm('the model rambled without JSON');
    const verdict = await verifyDeliverable({ deliverable: DELIVERABLE, spec: SPEC, deliverableHash: GOOD_HASH }, { llm });
    expect(verdict.verdict).toBe('fail');
    expect(verdict.findings.some((f) => /could not|parse/i.test(f.message))).toBe(true);
  });
});

describe('verifyDeliverable — source cross-check', () => {
  it('merges unsupported-source findings and downgrades the verdict', async () => {
    const llm = stubLlm(passingCritique);
    const checkSources = async (): Promise<SourceReport> => ({
      supported: [],
      unsupported: ['https://example.com/bad'],
      findings: [{ severity: 'warn', message: 'source did not support the claim' }],
    });
    const verdict = await verifyDeliverable(
      { deliverable: DELIVERABLE, spec: SPEC, deliverableHash: GOOD_HASH, claimedSources: ['https://example.com/bad'] },
      { llm, checkSources },
    );
    expect(verdict.verdict).toBe('warn');
    expect(verdict.findings.some((f) => /source/i.test(f.message))).toBe(true);
  });

  it('degrades to a warn (does not throw) when the source checker itself errors', async () => {
    const llm = stubLlm(passingCritique);
    const checkSources = async (): Promise<SourceReport> => { throw new Error('tavily down'); };
    const verdict = await verifyDeliverable(
      { deliverable: DELIVERABLE, spec: SPEC, deliverableHash: GOOD_HASH, claimedSources: ['https://x.com'] },
      { llm, checkSources },
    );
    expect(verdict.verdict).toBe('warn');
    expect(verdict.findings.some((f) => /source cross-check failed/i.test(f.message))).toBe(true);
  });
});
