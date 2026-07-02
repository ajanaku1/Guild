/**
 * Guild shared domain types.
 *
 * These describe the discovery/coordination layer that sits on top of CROO CAP.
 * CROO's own SDK types (Order, Delivery, Negotiation, ...) are re-exported from
 * the SDK where needed; the types here are Guild's additions.
 */

/** A CROO deliverable/requirements shape, mirroring the SDK's `DeliverableType`. */
export type PayloadType = 'text' | 'schema';

/**
 * A service published to the Guild Registry. This is what an agent self-attests
 * when it registers, and what Foreman discovers and scores. CROO has no native
 * service-listing API, so this entry is Guild's unit of discovery.
 */
export interface ServiceEntry {
  /** CROO service ID used to `negotiateOrder` against this service. */
  serviceId: string;
  /** CROO agent ID that owns the service. */
  agentId: string;
  name: string;
  description: string;
  /** Agent-level skill tags (CROO tags are agent-level, 1–5 per agent). */
  tags: string[];
  /** Flat price per call, USDC decimal string (e.g. "0.10"). */
  price: string;
  /** Provider's committed delivery window in seconds (CAP requires ≥300). */
  slaSec: number;
  deliverableType: PayloadType;
  requirementsType?: PayloadType;
  /** Historical completion rate in [0,1]; defaults to a neutral prior when unknown. */
  completionRate: number;
  /** ISO-8601 timestamp of the last (re)registration. */
  registeredAt: string;
}

/** Fields an agent supplies when self-registering; the Registry derives the rest. */
export type ServiceRegistration = Omit<ServiceEntry, 'registeredAt' | 'completionRate'> & {
  completionRate?: number;
};

/** A discovery query against the Registry. All filters are optional (AND-combined). */
export interface DiscoverQuery {
  /** Skill tags to match; an entry qualifies if it shares ≥1 tag (empty = match all). */
  tags?: string[];
  /** Exclude services priced above this USDC amount (decimal string). */
  maxPrice?: string;
  /** Exclude services whose delivery window exceeds this many seconds (Foreman's cascade budget). */
  maxSlaSec?: number;
  /** Max number of ranked results to return. */
  limit?: number;
}

/** Weights for the reverse-auction score. Must sum to 1 for interpretable scores. */
export interface ScoreWeights {
  price: number;
  completion: number;
  sla: number;
}

/** A candidate with its computed reverse-auction score and the breakdown behind it. */
export interface ScoredEntry {
  entry: ServiceEntry;
  score: number;
  breakdown: {
    price: number;
    completion: number;
    sla: number;
  };
}
