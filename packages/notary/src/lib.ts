/** Library surface of @guild/notary (importable without booting the agent). */
export { verifyDeliverable, type VerifyDeps } from './verify.js';
export { createVerifyHandler } from './handler.js';
export { createTavilySourceChecker, domainOf, type SourceChecker } from './sources.js';
export type { Verdict, VerifyInput, Finding, SourceReport, VerdictLevel, Severity } from './types.js';
