/** Library surface of @guild/foreman (importable without booting the agent). */
export { orchestrate, type OrchestrateDeps, type OrchestrateInput, type HireFn } from './orchestrate.js';
export { renderDossier, INLINE_LIMIT_BYTES } from './dossier.js';
export { planGoal } from './plan.js';
export { createCrewDiscovery, type CrewSources } from './crew.js';
export { ReputationLedger, BLACKLIST_THRESHOLD, type ReputationTracker, type ReputationRecord } from './reputation.js';
export { planSlaCascade, fitsWithinCascade, workerTimeoutMs, verifyTimeoutMs, type SlaCascade } from './sla.js';
export { createDossierHandler, type RunFn, type UploadFn, type HandlerDefaults } from './handler.js';
export type { Dossier, Finding, Gap, Subtask, Plan, NotaryVerdict } from './types.js';
