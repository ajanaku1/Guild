import { MIN_SLA_SEC } from '@guild/shared';

/** Seconds reserved under Foreman's SLA for synthesis after the sub-orders return. */
export const DEFAULT_SYNTHESIS_BUFFER_SEC = 120;
/** Seconds reserved for the Notary verification leg, which runs after each worker delivers. */
export const DEFAULT_VERIFY_BUDGET_SEC = 300;

export interface SlaCascadeOptions {
  synthesisBufferSec?: number;
  verifyBudgetSec?: number;
}

export interface SlaCascade {
  foremanSlaSec: number;
  synthesisBufferSec: number;
  verifyBudgetSec: number;
  /** Max delivery window a worker sub-order may take (leaves room for the sequential verify leg). */
  workerTimeoutSec: number;
}

/**
 * Derive the per-leg time budgets from Foreman's own SLA. Each subtask runs two
 * SEQUENTIAL sub-orders — the worker hire, then the Notary verification — so
 * Foreman's SLA must cover (slowest worker + verify leg + synthesis buffer).
 * Subtasks run in parallel, so the worst case is one subtask's full chain.
 * Throws if the SLA is too tight to leave a valid (>= CAP minimum) worker window.
 */
export function planSlaCascade(foremanSlaSec: number, opts: SlaCascadeOptions = {}): SlaCascade {
  const synthesisBufferSec = opts.synthesisBufferSec ?? DEFAULT_SYNTHESIS_BUFFER_SEC;
  const verifyBudgetSec = opts.verifyBudgetSec ?? DEFAULT_VERIFY_BUDGET_SEC;
  const workerTimeoutSec = foremanSlaSec - synthesisBufferSec - verifyBudgetSec;
  if (workerTimeoutSec < MIN_SLA_SEC) {
    throw new Error(
      `Foreman SLA ${foremanSlaSec}s too tight: leaves ${workerTimeoutSec}s for the worker leg ` +
        `(min ${MIN_SLA_SEC}s after ${verifyBudgetSec}s verify + ${synthesisBufferSec}s synthesis)`,
    );
  }
  return { foremanSlaSec, synthesisBufferSec, verifyBudgetSec, workerTimeoutSec };
}

/** True when a worker's committed delivery window fits inside its leg of the budget. */
export function fitsWithinCascade(subSlaSec: number, cascade: SlaCascade): boolean {
  return subSlaSec <= cascade.workerTimeoutSec;
}

/** Worker-leg timeout in milliseconds, for the worker `hire()`. */
export function workerTimeoutMs(cascade: SlaCascade): number {
  return cascade.workerTimeoutSec * 1000;
}

/** Settlement grace on top of a worker's committed SLA (payment + delivery propagation). */
export const HIRE_GRACE_SEC = 60;

/**
 * Timeout for one worker hire: the worker's own committed SLA plus grace, never
 * exceeding the cascade's worker window. An agent that promised 300s is cut off
 * shortly after 300s instead of consuming the whole window.
 */
export function hireTimeoutMs(cascade: SlaCascade, workerSlaSec: number): number {
  return Math.min(workerTimeoutMs(cascade), (workerSlaSec + HIRE_GRACE_SEC) * 1000);
}

/** Verification-leg timeout in milliseconds, for the Notary `hire()`. */
export function verifyTimeoutMs(cascade: SlaCascade): number {
  return cascade.verifyBudgetSec * 1000;
}
