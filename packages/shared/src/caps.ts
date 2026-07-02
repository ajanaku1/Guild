/**
 * Narrow structural interfaces over the CROO SDK, so the provider loop and
 * `hire()` can be unit-tested against fakes while the real `AgentClient` and
 * `EventStream` satisfy them at runtime.
 */

/** A CAP WebSocket event (subset of the SDK `Event` shape we consume). */
export interface CapEvent {
  type: string;
  negotiation_id?: string;
  order_id?: string;
  service_id?: string;
  reason?: string;
}

/** Event stream: register handlers by event type, then close. */
export interface CapEventStream {
  on(type: string, handler: (event: CapEvent) => void): void;
  close(): void;
}

/** Deliverable payload submitted by a provider. */
export interface DeliverPayload {
  deliverableType: string;
  deliverableText?: string;
  deliverableSchema?: string;
}

/** Subset of AgentClient the provider loop needs. */
export interface ProviderClient {
  connectWebSocket(): Promise<CapEventStream>;
  getNegotiation(negotiationId: string): Promise<{ negotiationId: string; serviceId: string; requirements: string }>;
  acceptNegotiation(negotiationId: string): Promise<{ order: { orderId: string } }>;
  deliverOrder(orderId: string, req: DeliverPayload): Promise<unknown>;
  rejectOrder(orderId: string, reason: string): Promise<void>;
}

/** Subset of AgentClient the requester `hire()` needs. */
export interface RequesterClient {
  connectWebSocket(): Promise<CapEventStream>;
  negotiateOrder(req: { serviceId: string; requirements?: string }): Promise<{ negotiationId: string }>;
  payOrder(orderId: string): Promise<{ txHash: string }>;
  getDelivery(orderId: string): Promise<{ orderId: string; deliverableText: string; contentHash: string }>;
}
