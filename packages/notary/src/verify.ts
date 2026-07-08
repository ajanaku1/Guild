import { verifyContentHash, extractJson, type LlmClient } from '@guild/shared';
import type { VerifyInput, Verdict, Finding, Severity, SourceReport } from './types.js';

export interface VerifyDeps {
  llm: LlmClient;
  /** Optional source claim-support check (Tavily/Firecrawl); skipped if absent. */
  checkSources?: (sources: string[], deliverable: string) => Promise<SourceReport>;
}

interface Critique {
  refuted: boolean;
  confidence: number;
  findings: Finding[];
}

const CRITIQUE_SYSTEM =
  'You are an adversarial deliverable verifier. Your job is to REFUTE the claim ' +
  'that the deliverable satisfies its spec. Default to refuted=true when uncertain. ' +
  'Reply with ONLY a JSON object: {"refuted": boolean, "confidence": number between 0 and 1, ' +
  '"findings": [{"severity": "info"|"warn"|"critical", "message": string}]}. ' +
  '"confidence" is your confidence (0..1) in the refuted judgment you report — how sure you ' +
  'are that the deliverable does (refuted=true) or does not (refuted=false) fail the spec.';

/**
 * Verify a deliverable against its spec. The on-chain hash comparison is a
 * deterministic gate that runs first: a mismatch fails immediately with no LLM
 * involvement (tamper detection is never an opinion). If the hash matches, an
 * adversarial critique (refute-by-default) and optional source cross-check run.
 */
export async function verifyDeliverable(input: VerifyInput, deps: VerifyDeps): Promise<Verdict> {
  const hash = verifyContentHash(input.deliverable, input.deliverableHash);
  if (!hash.match) return tamperVerdict();

  let critique: Critique;
  try {
    critique = await runCritique(deps.llm, input);
  } catch (err) {
    // The hash gate already PASSED — an LLM outage must not masquerade as tampering.
    return critiqueUnavailableVerdict(err);
  }
  const findings = [...critique.findings];
  if (deps.checkSources && input.claimedSources?.length) {
    // Source corroboration is advisory (warn-only); a failing checker must
    // degrade to a warn, never abort an otherwise-complete verdict.
    try {
      const report = await deps.checkSources(input.claimedSources, input.deliverable);
      findings.push(...report.findings);
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'unknown error';
      findings.push({ severity: 'warn', message: `source cross-check failed: ${detail}` });
    }
  }
  return aggregate(critique, findings);
}

/**
 * The hash verified but the adversarial critique could not run (LLM outage).
 * Failing is still the safe verdict — quality is unvouched — but hashMatch
 * reports the truth so a connectivity problem never reads as tampering.
 */
function critiqueUnavailableVerdict(err: unknown): Verdict {
  const detail = err instanceof Error ? err.message : 'unknown error';
  return {
    verdict: 'fail',
    confidence: 0.5,
    reproduced: false,
    hashMatch: true,
    findings: [{ severity: 'critical', message: `hash verified, but the adversarial critique could not run: ${detail}` }],
  };
}

/** Deterministic tamper verdict: recomputed hash != on-chain anchor. */
function tamperVerdict(): Verdict {
  return {
    verdict: 'fail',
    confidence: 1,
    reproduced: false,
    hashMatch: false,
    findings: [{ severity: 'critical', message: 'deliverable hash does not match the on-chain anchor (tampered or wrong hash)' }],
  };
}

async function runCritique(llm: LlmClient, input: VerifyInput): Promise<Critique> {
  const prompt =
    `SPEC:\n${input.spec}\n\nDELIVERABLE:\n${input.deliverable}\n\n` +
    'Refute that the deliverable satisfies the spec, or confirm it if it genuinely does.';
  const text = await llm.complete(prompt, { system: CRITIQUE_SYSTEM });
  return parseCritique(text) ?? refuteByDefault();
}

/** Fallback when the model returns unparseable output — safest is to refuse to pass. */
function refuteByDefault(): Critique {
  return {
    refuted: true,
    confidence: 0.5,
    findings: [{ severity: 'critical', message: 'could not parse verifier output; failing by default' }],
  };
}

function aggregate(critique: Critique, findings: Finding[]): Verdict {
  const verdict = critique.refuted || hasSeverity(findings, 'critical')
    ? 'fail'
    : hasSeverity(findings, 'warn')
      ? 'warn'
      : 'pass';
  return { verdict, confidence: clampConfidence(critique.confidence), findings, reproduced: true, hashMatch: true };
}

function hasSeverity(findings: Finding[], severity: Severity): boolean {
  return findings.some((f) => f.severity === severity);
}

function clampConfidence(n: number): number {
  return Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0.5;
}

/** Parse and validate the critique JSON (tolerating ```json fences); null if malformed. */
function parseCritique(text: string): Critique | null {
  const raw = extractJson(text);
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.refuted !== 'boolean') return null;
  return {
    refuted: obj.refuted,
    confidence: typeof obj.confidence === 'number' ? obj.confidence : 0.5,
    findings: parseFindings(obj.findings),
  };
}

function parseFindings(raw: unknown): Finding[] {
  if (!Array.isArray(raw)) return [];
  const severities: Severity[] = ['info', 'warn', 'critical'];
  return raw.flatMap((item): Finding[] => {
    if (!item || typeof item !== 'object') return [];
    const f = item as Record<string, unknown>;
    const severity = severities.includes(f.severity as Severity) ? (f.severity as Severity) : 'info';
    return typeof f.message === 'string' ? [{ severity, message: f.message }] : [];
  });
}
