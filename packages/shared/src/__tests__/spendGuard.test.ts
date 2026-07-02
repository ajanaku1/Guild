import { describe, it, expect } from 'vitest';
import { SpendGuard, toMicro } from '../spendGuard.js';

describe('toMicro', () => {
  it('parses USDC decimal strings to 6-dp integer micro-units', () => {
    expect(toMicro('0.10')).toBe(100_000n);
    expect(toMicro('1')).toBe(1_000_000n);
    expect(toMicro('0.000001')).toBe(1n);
    expect(toMicro('12.5')).toBe(12_500_000n);
  });

  it('rejects invalid, negative, or over-precise amounts', () => {
    expect(() => toMicro('free')).toThrow();
    expect(() => toMicro('-1')).toThrow();
    expect(() => toMicro('0.1234567')).toThrow(); // >6 decimals
    expect(() => toMicro('')).toThrow();
  });
});

describe('SpendGuard', () => {
  it('allows a spend within both the cap and the purse balance', () => {
    const guard = SpendGuard.fromUsdc('1.00');
    expect(guard.check('0.50', '5.00').ok).toBe(true);
  });

  it('blocks a spend that would exceed the per-order cap', () => {
    const guard = SpendGuard.fromUsdc('1.00');
    guard.reserve('0.80', '5.00');
    const res = guard.check('0.30', '5.00');
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/cap/i);
  });

  it('blocks a spend the purse cannot cover (pre-flight balance check)', () => {
    const guard = SpendGuard.fromUsdc('10.00');
    const res = guard.check('2.00', '1.00');
    expect(res.ok).toBe(false);
    expect(res.reason).toMatch(/purse|balance/i);
  });

  it('rejects a non-positive amount', () => {
    const guard = SpendGuard.fromUsdc('1.00');
    expect(guard.check('0', '5.00').ok).toBe(false);
  });

  it('accumulates reserved spend and reports remaining budget', () => {
    const guard = SpendGuard.fromUsdc('1.00');
    expect(guard.reserve('0.30', '5.00').ok).toBe(true);
    expect(guard.reserve('0.20', '5.00').ok).toBe(true);
    expect(guard.spentUsdc()).toBe('0.500000');
    expect(guard.remainingUsdc()).toBe('0.500000');
    expect(guard.check('0.60', '5.00').ok).toBe(false); // 0.5 + 0.6 > 1.0
    expect(guard.check('0.50', '5.00').ok).toBe(true);
  });

  it('reserve does not record a spend that violates the cap', () => {
    const guard = SpendGuard.fromUsdc('1.00');
    const res = guard.reserve('1.50', '5.00');
    expect(res.ok).toBe(false);
    expect(guard.spentUsdc()).toBe('0.000000');
  });

  it('release returns a reservation to the budget (failed subcontract never paid)', () => {
    const guard = SpendGuard.fromUsdc('1.00');
    guard.reserve('0.40', '5.00');
    guard.release('0.40');
    expect(guard.spentUsdc()).toBe('0.000000');
    expect(guard.remainingUsdc()).toBe('1.000000');
  });

  it('cumulative purse gating: concurrent reservations cannot overrun a one-shot purse', () => {
    const guard = SpendGuard.fromUsdc('2.00');
    // Purse only holds 1.00; two 0.60 reservations must not both succeed.
    expect(guard.reserve('0.60', '1.00').ok).toBe(true);
    const second = guard.reserve('0.60', '1.00');
    expect(second.ok).toBe(false);
    expect(second.reason).toMatch(/purse|balance/i);
  });
});
