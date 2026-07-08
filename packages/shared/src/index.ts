/** Public API of @guild/shared — the reusable CAP + discovery layer. */
export type {
  PayloadType,
  ServiceEntry,
  ServiceRegistration,
  DiscoverQuery,
  ScoreWeights,
  ScoredEntry,
} from './types.js';

export { scoreCandidates, DEFAULT_WEIGHTS } from './scoring.js';
export { filterCandidates, rankMatches } from './discovery.js';
export { RegistryClient, type RegistryHealth } from './registryClient.js';
export { CrooPublicClient, CROO_PUBLIC_API_URL } from './crooPublic.js';
export { loadAgentConfig, createClient, withTransientRetry, isTransientNetworkError, connectWebSocketWithRetry, type AgentConfig } from './client.js';
export { readUsdcBalance, USDC_ADDRESS } from './balance.js';
export { SpendGuard, toMicro, fromMicro, type SpendCheck } from './spendGuard.js';
export { computeContentHash, hashesMatch, verifyContentHash, type HashVerification } from './hash.js';
export { createLlm, loadLlmConfig, type LlmClient, type LlmConfig, type CompleteOptions } from './llm.js';
export { serve, type ProviderJob, type ProviderResult, type ProviderHandler, type ProviderHandle } from './provider.js';
export { hire, type HireRequest, type HireOptions, type HireResult } from './requester.js';
export type {
  CapEvent,
  CapEventStream,
  DeliverPayload,
  ProviderClient,
  RequesterClient,
} from './caps.js';
export {
  parseRegistration,
  isServiceEntry,
  MIN_SLA_SEC,
  NEUTRAL_COMPLETION_PRIOR,
  type ParseResult,
} from './validation.js';
export { clamp01, isValidPriceString, parsePrice, parseNonNegative, extractJson } from './util.js';
