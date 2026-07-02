/** Foreman's planning + orchestration domain types. */

/** One decomposed unit of work, matched to a specialist agent via skill tags. */
export interface Subtask {
  id: string;
  description: string;
  /** Skill-tag query used to discover candidate agents in the Guild Registry. */
  tags: string[];
  /** One-line spec describing what a correct deliverable must contain (fed to Notary). */
  spec: string;
}

export interface Plan {
  subtasks: Subtask[];
}

/** Notary's verdict shape as Foreman consumes it (structural subset). */
export interface NotaryVerdict {
  verdict: 'pass' | 'warn' | 'fail';
  confidence: number;
  hashMatch: boolean;
}

/** A subtask that was fulfilled and verified. */
export interface Finding {
  subtask: Subtask;
  serviceId: string;
  deliverable: string;
  verdict: NotaryVerdict | null;
  payTxHash: string;
  contentHash: string;
  /** Notary's pay tx for the verification leg ('' if verification was skipped/failed). */
  notaryTxHash: string;
}

/** A subtask that could not be completed, with the reason (graceful degradation). */
export interface Gap {
  subtask: Subtask;
  reason: string;
}

/** The synthesized result Foreman delivers. */
export interface Dossier {
  goal: string;
  summary: string;
  findings: Finding[];
  gaps: Gap[];
  totalSpentUsdc: string;
  receipts: string[];
}
