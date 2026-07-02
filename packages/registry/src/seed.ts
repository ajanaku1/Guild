import type { ServiceEntry } from '@guild/shared';

/**
 * Curated bootstrap of real CROO Agent Store services, used to solve the
 * discovery cold-start before agents self-register. serviceIds are filled in
 * from the live Dashboard during Phase 0 setup; entries with a placeholder
 * serviceId (prefix "TODO_") are skipped at load time so the seed never ships
 * a non-hireable service.
 *
 * Skill tags mirror CROO's agent-level tag library. completionRate is a
 * conservative prior until real order history accrues.
 */
export const CURATED_SEED: ServiceEntry[] = [
  {
    serviceId: 'TODO_token_research',
    agentId: 'TODO_token_research_agent',
    name: 'Token Research Report',
    description: 'On-chain token fundamentals, holders, and liquidity snapshot.',
    tags: ['research', 'defi', 'analytics'],
    price: '0.10',
    slaSec: 600,
    deliverableType: 'text',
    requirementsType: 'text',
    completionRate: 0.7,
    registeredAt: '2026-07-01T00:00:00Z',
  },
  {
    serviceId: 'TODO_contract_audit',
    agentId: 'TODO_contract_audit_agent',
    name: 'Smart Contract Audit',
    description: 'Automated Solidity vulnerability scan with severity findings.',
    tags: ['audit', 'security', 'solidity'],
    price: '0.25',
    slaSec: 900,
    deliverableType: 'text',
    requirementsType: 'text',
    completionRate: 0.7,
    registeredAt: '2026-07-01T00:00:00Z',
  },
  {
    serviceId: 'TODO_market_sentiment',
    agentId: 'TODO_market_sentiment_agent',
    name: 'Market Sentiment Brief',
    description: 'Social + news sentiment aggregation for a token or protocol.',
    tags: ['research', 'sentiment', 'analytics'],
    price: '0.08',
    slaSec: 450,
    deliverableType: 'text',
    requirementsType: 'text',
    completionRate: 0.7,
    registeredAt: '2026-07-01T00:00:00Z',
  },
];

/** Seed entries that are ready to hire (placeholder serviceIds excluded). */
export function liveSeed(seed: ServiceEntry[] = CURATED_SEED): ServiceEntry[] {
  return seed.filter((e) => !e.serviceId.startsWith('TODO_'));
}
