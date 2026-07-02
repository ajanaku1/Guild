/**
 * Spend guard: bounds subcontract spend to a per-order cap and refuses any spend
 * the agent's purse can't cover pre-flight. Ported from the Obol pattern. All
 * math is in integer micro-USDC (6 dp) so money never touches floating point.
 */

const USDC_DECIMALS = 6;
const MICRO_PER_USDC = 1_000_000n;
const DECIMAL_RE = /^\d+(\.\d+)?$/;

/** Parse a USDC decimal string into integer micro-units; throws on invalid input. */
export function toMicro(usdc: string): bigint {
  const s = usdc.trim();
  if (!DECIMAL_RE.test(s)) throw new Error(`invalid USDC amount: "${usdc}"`);
  const [whole = '0', frac = ''] = s.split('.');
  if (frac.length > USDC_DECIMALS) throw new Error(`too many decimals (max ${USDC_DECIMALS}): "${usdc}"`);
  const paddedFrac = frac.padEnd(USDC_DECIMALS, '0');
  return BigInt(whole) * MICRO_PER_USDC + BigInt(paddedFrac || '0');
}

/** Render integer micro-units back to a fixed 6-dp USDC string. */
export function fromMicro(micro: bigint): string {
  const whole = micro / MICRO_PER_USDC;
  const frac = (micro % MICRO_PER_USDC).toString().padStart(USDC_DECIMALS, '0');
  return `${whole}.${frac}`;
}

export interface SpendCheck {
  ok: boolean;
  reason?: string;
}

export class SpendGuard {
  private spentMicro = 0n;

  private constructor(private readonly capMicro: bigint) {}

  static fromUsdc(cap: string): SpendGuard {
    return new SpendGuard(toMicro(cap));
  }

  /**
   * Would this spend be allowed? Gating is CUMULATIVE: total committed + amount
   * must fit both the per-order cap and the pre-flight purse balance, so N
   * concurrent reservations can't collectively overrun a purse that covers only
   * one. Read-only — use `reserve` to also record it.
   */
  check(amount: string, purseBalance: string): SpendCheck {
    return this.evaluate(toMicro(amount), toMicro(purseBalance));
  }

  /**
   * Atomically check and record a spend. Synchronous (no await between check and
   * commit) so parallel subcontracts each see the updated total — the correct
   * guard against concurrent overspend. Returns the same verdict as `check`;
   * only commits when ok.
   */
  reserve(amount: string, purseBalance: string): SpendCheck {
    const amountMicro = toMicro(amount);
    const result = this.evaluate(amountMicro, toMicro(purseBalance));
    if (result.ok) this.spentMicro += amountMicro;
    return result;
  }

  /** Return a prior reservation to the budget (e.g. when the subcontract never paid). */
  release(amount: string): void {
    const amountMicro = toMicro(amount);
    this.spentMicro = this.spentMicro > amountMicro ? this.spentMicro - amountMicro : 0n;
  }

  private evaluate(amountMicro: bigint, purseMicro: bigint): SpendCheck {
    if (amountMicro <= 0n) return { ok: false, reason: 'amount must be positive' };
    if (this.spentMicro + amountMicro > this.capMicro) {
      return { ok: false, reason: `exceeds per-order cap (remaining ${this.remainingUsdc()})` };
    }
    if (this.spentMicro + amountMicro > purseMicro) {
      return { ok: false, reason: `insufficient purse balance (${fromMicro(purseMicro)})` };
    }
    return { ok: true };
  }

  spentUsdc(): string {
    return fromMicro(this.spentMicro);
  }

  remainingUsdc(): string {
    return fromMicro(this.capMicro - this.spentMicro);
  }
}
