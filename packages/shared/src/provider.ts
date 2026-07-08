import { EventType } from '@croo-network/sdk';
import { fromMicro } from './spendGuard.js';
import type { CapEvent, CapEventStream, DeliverPayload, ProviderClient } from './caps.js';

/** A paid order handed to the provider's handler for fulfillment. */
export interface ProviderJob {
  orderId: string;
  serviceId: string;
  requirements: string;
  /** What the buyer paid, as a USDC decimal string (absent when the client can't look orders up). */
  priceUsdc?: string;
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
  /** Negotiations already accepted (or being accepted), so event + sweep can't double-accept. */
  negotiated: Set<string>;
  /** Orders already handed to the handler, so event + sweep can't double-fulfill. */
  started: Set<string>;
  /** Rejects that failed to send (orderId → reason); the sweep retries them until they land. */
  failedRejects: Map<string, string>;
  /** Finished deliverables whose deliver call failed (orderId → payload); the sweep retries them. */
  failedDeliveries: Map<string, DeliverPayload>;
  logger: Logger;
}

/** How often the catch-up sweep polls for negotiations/payments missed while disconnected. */
const SWEEP_INTERVAL_MS = 30_000;

/**
 * Generic provider loop: accept every negotiation, and when an order is paid run
 * the handler and deliver its result. A handler error rejects the order (SLA
 * auto-refund is the backstop) rather than crashing the loop. Orders that expire
 * or are rejected before payment are evicted so the pending map can't leak.
 *
 * Pass `sharedStream` when the agent also acts as a requester: CROO allows one
 * WebSocket per SDK key, so provider serving and outbound `hire()` calls must
 * share a single connection.
 */
export async function serve(
  client: ProviderClient,
  handler: ProviderHandler,
  logger: Logger = console,
  sharedStream?: CapEventStream,
): Promise<ProviderHandle> {
  const ctx: ProviderCtx = { client, handler, pending: new Map(), negotiated: new Set(), started: new Set(), failedRejects: new Map(), failedDeliveries: new Map(), logger };
  const stream = sharedStream ?? (await client.connectWebSocket());

  stream.on(EventType.NegotiationCreated, (e) => void acceptPending(ctx, e.negotiation_id));
  stream.on(EventType.OrderPaid, (e) => void fulfillPaid(ctx, e.order_id));
  stream.on(EventType.OrderExpired, (e) => evict(ctx, e));
  stream.on(EventType.OrderRejected, (e) => evict(ctx, e));

  void sweep(ctx);
  const sweeper = canSweep(client) ? setInterval(() => void sweep(ctx), SWEEP_INTERVAL_MS) : undefined;
  return {
    stop: () => {
      if (sweeper) clearInterval(sweeper);
      stream.close();
    },
  };
}

function canSweep(client: ProviderClient): boolean {
  return typeof client.listNegotiations === 'function' || typeof client.listOrders === 'function';
}

/**
 * Catch-up sweep: WS events missed while disconnected (a negotiation created,
 * an order paid) otherwise strand the counterparty until their SLA expires.
 * Polling the list endpoints recovers them; the negotiated/started sets keep
 * the event path and the sweep from double-processing.
 */
async function sweep(ctx: ProviderCtx): Promise<void> {
  try {
    const pending = (await ctx.client.listNegotiations?.({ status: 'pending', role: 'provider' })) ?? [];
    for (const neg of pending) {
      if (ctx.negotiated.has(neg.negotiationId)) continue;
      ctx.logger.info(`sweep: recovering missed negotiation ${neg.negotiationId}`);
      await acceptPending(ctx, neg.negotiationId);
    }
    const paid = (await ctx.client.listOrders?.({ status: 'paid', role: 'provider' })) ?? [];
    for (const order of paid) {
      if (ctx.started.has(order.orderId)) continue;
      if (!ctx.pending.has(order.orderId) && !(await recoverJob(ctx, order))) continue;
      ctx.logger.info(`sweep: recovering missed payment for order ${order.orderId}`);
      await fulfillPaid(ctx, order.orderId);
    }
    await retryFailedDeliveries(ctx);
    await retryFailedRejects(ctx);
  } catch (err) {
    ctx.logger.error('catch-up sweep failed:', err);
  }
}

/** Re-send finished deliverables whose deliver call failed on a flaky connection. */
async function retryFailedDeliveries(ctx: ProviderCtx): Promise<void> {
  for (const [orderId, payload] of ctx.failedDeliveries) {
    try {
      await ctx.client.deliverOrder(orderId, payload);
      ctx.failedDeliveries.delete(orderId);
      ctx.logger.info(`sweep: delivered order ${orderId} (retry after earlier failure)`);
    } catch (err) {
      if (await isNoLongerPaid(ctx, orderId)) {
        ctx.failedDeliveries.delete(orderId); // expired/settled — nothing left to deliver against
      } else {
        ctx.logger.error(`sweep: deliver retry failed for order ${orderId}:`, err);
      }
    }
  }
}

/**
 * Re-send rejects that failed on a flaky connection: until the reject lands the
 * order sits 'paid' with the buyer's money stranded (SLA auto-refund is the slow
 * backstop). An order that is no longer 'paid' (expired/settled) is dropped.
 */
async function retryFailedRejects(ctx: ProviderCtx): Promise<void> {
  for (const [orderId, reason] of ctx.failedRejects) {
    try {
      await ctx.client.rejectOrder(orderId, reason);
      ctx.failedRejects.delete(orderId);
      ctx.logger.info(`sweep: rejected order ${orderId} (retry after earlier failure)`);
    } catch (err) {
      if (await isNoLongerPaid(ctx, orderId)) {
        ctx.failedRejects.delete(orderId);
      } else {
        ctx.logger.error(`sweep: reject retry failed for order ${orderId}:`, err);
      }
    }
  }
}

/** True when the order's status shows there is nothing left to reject (expired/refunded/settled). */
async function isNoLongerPaid(ctx: ProviderCtx, orderId: string): Promise<boolean> {
  if (!ctx.client.getOrder) return false;
  try {
    return (await ctx.client.getOrder(orderId)).status !== 'paid';
  } catch {
    return false; // can't tell — keep retrying
  }
}

/**
 * Rebuild a paid order's job from its negotiation. The pending map is
 * in-memory, so a provider restarted between acceptance and payment would
 * otherwise strand the buyer's paid order until SLA expiry.
 */
async function recoverJob(ctx: ProviderCtx, order: { orderId: string; negotiationId: string; serviceId: string }): Promise<boolean> {
  if (!order.negotiationId) return false;
  try {
    const neg = await ctx.client.getNegotiation(order.negotiationId);
    ctx.pending.set(order.orderId, { serviceId: neg.serviceId || order.serviceId, requirements: neg.requirements });
    ctx.logger.info(`sweep: rebuilt job for order ${order.orderId} from negotiation ${order.negotiationId} (provider restarted?)`);
    return true;
  } catch (err) {
    ctx.logger.error(`sweep: could not rebuild job for paid order ${order.orderId}:`, err);
    return false;
  }
}

async function acceptPending(ctx: ProviderCtx, negotiationId: string | undefined): Promise<void> {
  if (!negotiationId || ctx.negotiated.has(negotiationId)) return;
  ctx.negotiated.add(negotiationId);
  try {
    const neg = await ctx.client.getNegotiation(negotiationId);
    const { order } = await ctx.client.acceptNegotiation(negotiationId);
    ctx.pending.set(order.orderId, { serviceId: neg.serviceId, requirements: neg.requirements });
    ctx.logger.info(`accepted negotiation ${negotiationId} -> order ${order.orderId}`);
  } catch (err) {
    ctx.negotiated.delete(negotiationId); // release the claim so the sweep can retry a transient failure
    ctx.logger.error(`failed to accept negotiation ${negotiationId} (sweep will retry):`, err);
  }
}

async function fulfillPaid(ctx: ProviderCtx, orderId: string | undefined): Promise<void> {
  if (!orderId || ctx.started.has(orderId)) return;
  const job = ctx.pending.get(orderId);
  if (!job) return;
  ctx.started.add(orderId);
  ctx.pending.delete(orderId);
  let result: ProviderResult;
  try {
    const priceUsdc = await lookupPriceUsdc(ctx, orderId);
    result = await ctx.handler({ orderId, ...job, ...(priceUsdc ? { priceUsdc } : {}) });
  } catch (err) {
    ctx.logger.error(`handler failed for order ${orderId}, rejecting:`, err);
    await ctx.client.rejectOrder(orderId, toReason(err)).catch((rejErr) => {
      ctx.failedRejects.set(orderId, toReason(err)); // sweep retries until it lands
      ctx.logger.error(`reject also failed for order ${orderId} (will retry on sweep):`, rejErr);
    });
    return;
  }
  // The deliverable exists — a failed deliver call is retried, never converted into a reject.
  const payload: DeliverPayload = { deliverableType: result.deliverableType ?? 'text', deliverableText: result.deliverableText };
  try {
    await ctx.client.deliverOrder(orderId, payload);
    ctx.logger.info(`delivered order ${orderId}`);
  } catch (err) {
    ctx.failedDeliveries.set(orderId, payload);
    ctx.logger.error(`deliver failed for order ${orderId} (will retry on sweep):`, err);
  }
}

/** Resolve the buyer's paid price (chain base units → USDC decimal); undefined when unavailable. */
async function lookupPriceUsdc(ctx: ProviderCtx, orderId: string): Promise<string | undefined> {
  if (!ctx.client.getOrder) return undefined;
  try {
    const order = await ctx.client.getOrder(orderId);
    return /^\d+$/.test(order.price) ? fromMicro(BigInt(order.price)) : undefined;
  } catch {
    return undefined; // price is an enrichment; a lookup failure must not block fulfillment
  }
}

/** Drop an order abandoned before payment (expired/rejected) so the map stays bounded. */
function evict(ctx: ProviderCtx, event: CapEvent): void {
  if (event.order_id) ctx.pending.delete(event.order_id);
}

function toReason(err: unknown): string {
  return err instanceof Error ? err.message.slice(0, 200) : 'handler error';
}
