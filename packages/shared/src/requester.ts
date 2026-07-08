import { EventType } from '@croo-network/sdk';
import type { CapEvent, CapEventStream, RequesterClient } from './caps.js';

export interface HireRequest {
  serviceId: string;
  requirements?: string;
}

export interface HireOptions {
  /** Reject if the order isn't delivered within this window (defaults to 300s, the CAP minimum). */
  timeoutMs?: number;
  /**
   * Reuse an already-connected event stream instead of opening a new socket.
   * CROO allows ONE WebSocket per SDK key, so an agent that is already serving
   * (provider loop holds the socket) MUST pass its stream here — a second
   * connect is refused as a duplicate-key policy violation. A shared stream is
   * never closed by the hire.
   */
  stream?: CapEventStream;
}

export interface HireResult {
  orderId: string;
  deliverableText: string;
  contentHash: string;
  payTxHash: string;
}

const DEFAULT_TIMEOUT_MS = 300_000;
/** Fallback order-status poll, recovering completions whose WS event was missed. */
const STATUS_POLL_MS = 60_000;

/**
 * Hire a service end-to-end over CAP: negotiate → (on OrderCreated) pay →
 * (on OrderCompleted) fetch delivery. Rejects on order rejection/expiry or SLA
 * timeout, always closing the event stream.
 */
export async function hire(client: RequesterClient, req: HireRequest, opts: HireOptions = {}): Promise<HireResult> {
  const stream = opts.stream ?? (await client.connectWebSocket());
  const ownsStream = opts.stream === undefined;
  return new HireSession(client, req, opts, stream, ownsStream).run();
}

/** Encapsulates one hire's event wiring and settle-once lifecycle. */
class HireSession {
  private negotiationId?: string;
  private orderId?: string;
  private payTxHash = '';
  private payPromise?: Promise<unknown>;
  private readonly earlyCreated: CapEvent[] = [];
  private settled = false;
  private completing = false;
  private timer?: ReturnType<typeof setTimeout>;
  private poller?: ReturnType<typeof setInterval>;
  private resolve!: (r: HireResult) => void;
  private reject!: (e: Error) => void;

  constructor(
    private readonly client: RequesterClient,
    private readonly req: HireRequest,
    private readonly opts: HireOptions,
    private readonly stream: CapEventStream,
    private readonly ownsStream: boolean,
  ) {}

  run(): Promise<HireResult> {
    return new Promise<HireResult>((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
      this.timer = setTimeout(() => this.fail(`hire timed out for service ${this.req.serviceId}`), this.opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      this.wire();
      if (this.client.getOrder) this.poller = setInterval(() => void this.pollStatus(), STATUS_POLL_MS);
      this.client.negotiateOrder({ serviceId: this.req.serviceId, requirements: this.req.requirements })
        .then((neg) => this.onNegotiated(neg.negotiationId))
        .catch((err: unknown) => this.fail(`negotiateOrder failed: ${message(err)}`));
    });
  }

  private wire(): void {
    const isMine = (e: CapEvent): boolean => e.order_id !== undefined && e.order_id === this.orderId;
    this.stream.on(EventType.OrderCreated, (e) => this.onCreated(e));
    this.stream.on(EventType.OrderCompleted, (e) => { if (isMine(e)) this.onCompleted(); });
    this.stream.on(EventType.OrderRejected, (e) => { if (isMine(e)) this.fail(`order rejected: ${e.reason ?? 'unknown'}`); });
    this.stream.on(EventType.OrderExpired, (e) => { if (isMine(e)) this.fail('order expired (SLA breach)'); });
    this.stream.on(EventType.NegotiationRejected, (e) => { if (e.negotiation_id === this.negotiationId) this.fail(`negotiation rejected: ${e.reason ?? 'unknown'}`); });
  }

  /** Buffer OrderCreated until we know our negotiationId, then process it (fixes the race). */
  private onCreated(e: CapEvent): void {
    if (this.negotiationId === undefined) { this.earlyCreated.push(e); return; }
    if (e.negotiation_id !== this.negotiationId || !e.order_id || this.orderId) return;
    this.orderId = e.order_id;
    this.payPromise = this.client.payOrder(e.order_id)
      .then((r) => { this.payTxHash = r.txHash; })
      .catch((err: unknown) => this.fail(`payOrder failed: ${message(err)}`));
  }

  private onNegotiated(id: string): void {
    this.negotiationId = id;
    const buffered = this.earlyCreated.splice(0);
    for (const e of buffered) this.onCreated(e);
  }

  /** WS events can be missed on a flapping socket; the order's status is the recovery truth. */
  private async pollStatus(): Promise<void> {
    if (!this.orderId || this.settled || !this.client.getOrder) return;
    try {
      const order = await this.client.getOrder(this.orderId);
      if (order.status === 'completed' || order.status === 'delivered') this.onCompleted();
      else if (order.status === 'rejected' || order.status === 'expired') this.fail(`order ${order.status} (recovered by status poll)`);
    } catch {
      // transient lookup failure; the next poll or a WS event will settle it
    }
  }

  /** Ensure the pay tx has settled (so payTxHash is populated) before fetching the delivery. */
  private onCompleted(): void {
    if (this.completing) return;
    this.completing = true;
    Promise.resolve(this.payPromise)
      .then(() => this.client.getDelivery(this.orderId!))
      .then((d) => this.done({ orderId: d.orderId, deliverableText: d.deliverableText, contentHash: d.contentHash, payTxHash: this.payTxHash }))
      .catch((err: unknown) => this.fail(`getDelivery failed: ${message(err)}`));
  }

  private cleanup(): void {
    if (this.timer) clearTimeout(this.timer);
    if (this.poller) clearInterval(this.poller);
    if (this.ownsStream) this.stream.close();
  }

  private done(r: HireResult): void {
    if (this.settled) return;
    this.settled = true;
    this.cleanup();
    this.resolve(r);
  }

  private fail(msg: string): void {
    if (this.settled) return;
    this.settled = true;
    this.cleanup();
    this.reject(new Error(msg));
  }
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
