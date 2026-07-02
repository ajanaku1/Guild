import { describe, it, expect } from 'vitest';
import {
  planSlaCascade,
  fitsWithinCascade,
  workerTimeoutMs,
  verifyTimeoutMs,
  DEFAULT_SYNTHESIS_BUFFER_SEC,
  DEFAULT_VERIFY_BUDGET_SEC,
} from '../sla.js';

describe('planSlaCascade', () => {
  it('splits Foreman’s SLA across the worker leg, the sequential verify leg, and a synthesis buffer', () => {
    const c = planSlaCascade(3600, { synthesisBufferSec: 300, verifyBudgetSec: 300 });
    expect(c.foremanSlaSec).toBe(3600);
    expect(c.synthesisBufferSec).toBe(300);
    expect(c.verifyBudgetSec).toBe(300);
    expect(c.workerTimeoutSec).toBe(3000); // 3600 - 300 verify - 300 synthesis
  });

  it('uses default buffers when none are given', () => {
    const c = planSlaCascade(3600);
    expect(c.synthesisBufferSec).toBe(DEFAULT_SYNTHESIS_BUFFER_SEC);
    expect(c.verifyBudgetSec).toBe(DEFAULT_VERIFY_BUDGET_SEC);
    expect(c.workerTimeoutSec).toBe(3600 - DEFAULT_SYNTHESIS_BUFFER_SEC - DEFAULT_VERIFY_BUDGET_SEC);
  });

  it('throws when the SLA leaves less than the CAP minimum for the worker leg', () => {
    // 800 - 300 verify - 300 synthesis = 200 < 300 min
    expect(() => planSlaCascade(800, { synthesisBufferSec: 300, verifyBudgetSec: 300 })).toThrow(/SLA/i);
  });
});

describe('fitsWithinCascade', () => {
  it('accepts a worker whose window fits its leg, rejects one that does not', () => {
    const c = planSlaCascade(3600, { synthesisBufferSec: 300, verifyBudgetSec: 300 }); // worker 3000
    expect(fitsWithinCascade(600, c)).toBe(true);
    expect(fitsWithinCascade(3000, c)).toBe(true);
    expect(fitsWithinCascade(3100, c)).toBe(false);
  });
});

describe('leg timeouts', () => {
  it('converts each leg to milliseconds for hire()', () => {
    const c = planSlaCascade(3600, { synthesisBufferSec: 300, verifyBudgetSec: 300 });
    expect(workerTimeoutMs(c)).toBe(3_000_000);
    expect(verifyTimeoutMs(c)).toBe(300_000);
  });
});
