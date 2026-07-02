import type { ProviderHandler } from '@guild/shared';
import { verifyDeliverable, type VerifyDeps } from './verify.js';
import type { VerifyInput, Verdict } from './types.js';

/**
 * Build the Notary provider handler: parse a `verify-deliverable` order's
 * requirements, run verification, and return the verdict as the deliverable.
 * Malformed input yields a fail verdict rather than throwing, so the order still
 * settles with a usable answer instead of triggering an SLA refund.
 */
export function createVerifyHandler(deps: VerifyDeps): ProviderHandler {
  return async (job) => {
    const input = parseRequirements(job.requirements);
    if (!input) return { deliverableText: JSON.stringify(malformedVerdict()) };
    try {
      return { deliverableText: JSON.stringify(await verifyDeliverable(input, deps)) };
    } catch (err) {
      // A runtime failure (e.g. LLM outage) still settles as a fail verdict,
      // so the order completes with an answer rather than triggering an SLA refund.
      return { deliverableText: JSON.stringify(errorVerdict(err)) };
    }
  };
}

/** Accept both camelCase and CROO snake_case field names; null if required fields are absent. */
function parseRequirements(requirements: string): VerifyInput | null {
  let raw: unknown;
  try {
    raw = JSON.parse(requirements);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const deliverable = str(r.deliverable);
  const spec = str(r.spec);
  const deliverableHash = str(r.deliverableHash ?? r.deliverable_hash);
  if (!deliverable || !spec || !deliverableHash) return null;
  const sources = r.claimedSources ?? r.claimed_sources;
  return {
    deliverable,
    spec,
    deliverableHash,
    ...(Array.isArray(sources) ? { claimedSources: sources.filter((s): s is string => typeof s === 'string') } : {}),
  };
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

function malformedVerdict(): Verdict {
  return {
    verdict: 'fail',
    confidence: 1,
    reproduced: false,
    hashMatch: false,
    findings: [{ severity: 'critical', message: 'invalid verify-deliverable request: expected {deliverable, spec, deliverable_hash}' }],
  };
}

function errorVerdict(err: unknown): Verdict {
  const detail = err instanceof Error ? err.message : 'unknown error';
  return {
    verdict: 'fail',
    confidence: 0.5,
    reproduced: false,
    hashMatch: false,
    findings: [{ severity: 'critical', message: `verification could not complete: ${detail}` }],
  };
}
