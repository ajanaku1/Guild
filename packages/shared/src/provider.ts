import { EventType } from '@croo-network/sdk';
import type { CapEvent, ProviderClient } from './caps.js';

/** A paid order handed to the provider's handler for fulfillment. */
export interface ProviderJob {
  orderId: string;
  serviceId: string;
  requirements: string;
}

/** What a handler returns; defaults to a text deliverable. */
export interface ProviderResult {
  deliverableText: string;
  deliverableType?: 'text' | 'schema';
}

export type ProviderHandler = (job: ProviderJob) => Promise<ProviderResult>;

/** Running provider; call `stop()` to close the stream. */
export interface ProviderHandle {
  stop(): void;
}

interface Logger {
  info(msg: string, ...args: unknown[]): void;
  error(msg: string, ...args: unknown[]): void;
}

interface PendingOrder {
  serviceId: string;
  requirements: string;
}

/** Everything the event handlers need, grouped so they take one context arg. */
interface ProviderCtx {
  client: ProviderClient;
  handler: ProviderHandler;
  pending: Map<string, PendingOrder>;
  logger: Logger;
}

/**
 * Generic provider loop: accept every negotiation, and when an order is paid run
 * the handler and deliver its result. A handler error rejects the order (SLA
 * auto-refund is the backstop) rather than crashing the loop. Orders that expire
 * or are rejected before payment are evicted so the pending map can't leak.
 */
export async function serve(
  client: ProviderClient,
  handler: ProviderHandler,
  logger: Logger = console,
): Promise<ProviderHandle> {
  const ctx: ProviderCtx = { client, handler, pending: new Map(), logger };
  const stream = await client.connectWebSocket();

  stream.on(EventType.NegotiationCreated, (e) => void onNegotiation(ctx, e));
  stream.on(EventType.OrderPaid, (e) => void onPaid(ctx, e));
  stream.on(EventType.OrderExpired, (e) => evict(ctx, e));
  stream.on(EventType.OrderRejected, (e) => evict(ctx, e));

  return { stop: () => stream.close() };
}

async function onNegotiation(ctx: ProviderCtx, event: CapEvent): Promise<void> {
  const negotiationId = event.negotiation_id;
  if (!negotiationId) return;
  try {
    const neg = await ctx.client.getNegotiation(negotiationId);
    const { order } = await ctx.client.acceptNegotiation(negotiationId);
    ctx.pending.set(order.orderId, { serviceId: neg.serviceId, requirements: neg.requirements });
    ctx.logger.info(`accepted negotiation ${negotiationId} -> order ${order.orderId}`);
  } catch (err) {
    ctx.logger.error(`failed to accept negotiation ${negotiationId}:`, err);
  }
}

async function onPaid(ctx: ProviderCtx, event: CapEvent): Promise<void> {
  const orderId = event.order_id;
  if (!orderId) return;
  const job = ctx.pending.get(orderId);
  if (!job) return;
  ctx.pending.delete(orderId);
  try {
    const result = await ctx.handler({ orderId, ...job });
    await ctx.client.deliverOrder(orderId, {
      deliverableType: result.deliverableType ?? 'text',
      deliverableText: result.deliverableText,
    });
    ctx.logger.info(`delivered order ${orderId}`);
  } catch (err) {
    ctx.logger.error(`handler failed for order ${orderId}, rejecting:`, err);
    await ctx.client.rejectOrder(orderId, toReason(err)).catch((rejErr) => {
      ctx.logger.error(`reject also failed for order ${orderId}:`, rejErr);
    });
  }
}

/** Drop an order abandoned before payment (expired/rejected) so the map stays bounded. */
function evict(ctx: ProviderCtx, event: CapEvent): void {
  if (event.order_id) ctx.pending.delete(event.order_id);
}

function toReason(err: unknown): string {
  return err instanceof Error ? err.message.slice(0, 200) : 'handler error';
}
