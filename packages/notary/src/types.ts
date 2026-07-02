/** Notary's verify-deliverable request and structured verdict. */

export type VerdictLevel = 'pass' | 'warn' | 'fail';
export type Severity = 'info' | 'warn' | 'critical';

/** Input to a verification: the deliverable, its spec, claimed sources, and on-chain hash. */
export interface VerifyInput {
  deliverable: string;
  spec: string;
  claimedSources?: string[];
  /** The on-chain-anchored keccak256 contentHash to check the deliverable against. */
  deliverableHash: string;
}

export interface Finding {
  severity: Severity;
  message: string;
}

/** A source claim-support result from the cross-check step. */
export interface SourceReport {
  supported: string[];
  unsupported: string[];
  findings: Finding[];
}

/** The structured verdict Notary returns (its own hash is anchored on-chain by the caller). */
export interface Verdict {
  verdict: VerdictLevel;
  confidence: number;
  findings: Finding[];
  /** Whether Notary reproduced the on-chain hash (keccak256 recompute matched the anchor). */
  reproduced: boolean;
  /** The deterministic on-chain hash comparison — always present, never an LLM opinion. */
  hashMatch: boolean;
}
