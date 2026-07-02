import type { ServiceEntry, PayloadType } from './types.js';
import { clamp01, isValidPriceString } from './util.js';

/** CAP requires a delivery SLA of at least 300 seconds. */
export const MIN_SLA_SEC = 300;

/** Completion rate assumed for a service with no track record yet. */
export const NEUTRAL_COMPLETION_PRIOR = 0.7;

const PAYLOAD_TYPES: readonly PayloadType[] = ['text', 'schema'];

export type ParseResult =
  | { ok: true; entry: ServiceEntry }
  | { ok: false; errors: string[] };

type Clock = () => string;

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null;
}

function isPayloadType(v: unknown): v is PayloadType {
  return typeof v === 'string' && (PAYLOAD_TYPES as readonly string[]).includes(v);
}

/** Collect the reasons `input` is not a valid registration, if any. */
function collectErrors(r: Record<string, unknown>): string[] {
  const errors: string[] = [];
  if (typeof r.serviceId !== 'string' || r.serviceId.length === 0) errors.push('serviceId is required');
  if (typeof r.agentId !== 'string' || r.agentId.length === 0) errors.push('agentId is required');
  if (typeof r.name !== 'string' || r.name.length === 0) errors.push('name is required');
  if (typeof r.description !== 'string') errors.push('description must be a string');
  if (!Array.isArray(r.tags) || r.tags.length === 0 || !r.tags.every((t) => typeof t === 'string')) {
    errors.push('tags must be a non-empty array of strings');
  }
  if (!isValidPriceString(r.price)) {
    errors.push('price must be a non-empty, non-negative numeric string');
  }
  if (typeof r.slaSec !== 'number' || r.slaSec < MIN_SLA_SEC) {
    errors.push(`slaSec must be a number >= ${MIN_SLA_SEC}`);
  }
  if (!isPayloadType(r.deliverableType)) errors.push('deliverableType must be "text" or "schema"');
  if (r.requirementsType !== undefined && !isPayloadType(r.requirementsType)) {
    errors.push('requirementsType must be "text" or "schema" when present');
  }
  return errors;
}

/**
 * Validate and normalize a self-attested registration into a `ServiceEntry`,
 * stamping `registeredAt` and applying the neutral completion prior. Pure: the
 * clock is injectable so callers (and tests) control the timestamp.
 */
export function parseRegistration(input: unknown, now: Clock = () => new Date().toISOString()): ParseResult {
  if (!isRecord(input)) return { ok: false, errors: ['registration must be an object'] };

  const errors = collectErrors(input);
  if (errors.length > 0) return { ok: false, errors };

  const r = input as Record<string, unknown> & { tags: string[] };
  const suppliedRate = Number.isFinite(r.completionRate)
    ? clamp01(r.completionRate as number)
    : NEUTRAL_COMPLETION_PRIOR;

  const entry: ServiceEntry = {
    serviceId: r.serviceId as string,
    agentId: r.agentId as string,
    name: r.name as string,
    description: r.description as string,
    tags: r.tags,
    price: r.price as string,
    slaSec: r.slaSec as number,
    deliverableType: r.deliverableType as PayloadType,
    ...(isPayloadType(r.requirementsType) ? { requirementsType: r.requirementsType } : {}),
    completionRate: suppliedRate,
    registeredAt: now(),
  };
  return { ok: true, entry };
}

/**
 * Type guard for a fully-formed persisted entry. Used when loading the store so
 * a single corrupt/legacy record can't poison discovery for the whole pool.
 */
export function isServiceEntry(x: unknown): x is ServiceEntry {
  if (!isRecord(x)) return false;
  if (collectErrors(x).length > 0) return false;
  return typeof x.registeredAt === 'string' && Number.isFinite(x.completionRate);
}
