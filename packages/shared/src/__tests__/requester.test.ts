import { describe, it, expect, vi } from 'vitest';
import { EventType } from '@croo-network/sdk';
import { hire } from '../requester.js';
import type { RequesterClient } from '../caps.js';
import { FakeStream, flush } from './fakeStream.js';

function fakeRequester(overrides: Partial<RequesterClient> = {}) {
  const stream = new FakeStream();
  const client: RequesterClient = {
    connectWebSocket: async () => stream,
    negotiateOrder: vi.fn(async () => ({ negotiationId: 'neg_1' })),
    payOrder: vi.fn(async () => ({ txHash: '0xpay' })),
    getDelivery: vi.fn(async () => ({ orderId: 'order_1', deliverableText: '{"ok":true}', contentHash: '0xabc' })),
    ...overrides,
  };
  return { client, stream };
}

describe('hire (requester)', () => {
  it('negotiates, pays on OrderCreated, and returns the delivery on completion', async () => {
    const { client, stream } = fakeRequester();
    const promise = hire(client, { serviceId: 'svc', requirements: '{}' }, { timeoutMs: 1000 });
    await flush(); // let negotiateOrder resolve and set negotiationId

    stream.emit(EventType.OrderCreated, { type: EventType.OrderCreated, negotiation_id: 'neg_1', order_id: 'order_1' });
    await flush(); // let payOrder resolve
    stream.emit(EventType.OrderCompleted, { type: EventType.OrderCompleted, order_id: 'order_1' });

    const result = await promise;
    expect(client.payOrder).toHaveBeenCalledWith('order_1');
    expect(result).toEqual({ orderId: 'order_1', deliverableText: '{"ok":true}', contentHash: '0xabc', payTxHash: '0xpay' });
    expect(stream.closed).toBe(true);
  });

  it('ignores events for a different negotiation/order', async () => {
    const { client, stream } = fakeRequester();
    const promise = hire(client, { serviceId: 'svc' }, { timeoutMs: 1000 });
    await flush();
    stream.emit(EventType.OrderCreated, { type: EventType.OrderCreated, negotiation_id: 'someone_else', order_id: 'other' });
    await flush();
    expect(client.payOrder).not.toHaveBeenCalled();

    stream.emit(EventType.OrderCreated, { type: EventType.OrderCreated, negotiation_id: 'neg_1', order_id: 'order_1' });
    await flush();
    stream.emit(EventType.OrderCompleted, { type: EventType.OrderCompleted, order_id: 'order_1' });
    await promise;
    expect(client.payOrder).toHaveBeenCalledWith('order_1');
  });

  it('handles OrderCreated arriving before negotiate resolves (buffered, no hang)', async () => {
    let releaseNeg!: () => void;
    const gate = new Promise<void>((res) => { releaseNeg = res; });
    const negotiateOrder = vi.fn(async () => { await gate; return { negotiationId: 'neg_1' }; });
    const { client, stream } = fakeRequester({ negotiateOrder });

    const promise = hire(client, { serviceId: 'svc' }, { timeoutMs: 1000 });
    await flush(); // connect resolves, handlers wired, negotiate pending on the gate

    // OrderCreated arrives while negotiationId is still unknown → must be buffered, not dropped.
    stream.emit(EventType.OrderCreated, { type: EventType.OrderCreated, negotiation_id: 'neg_1', order_id: 'order_1' });
    await flush();
    expect(client.payOrder).not.toHaveBeenCalled();

    releaseNeg(); // negotiate resolves → buffered event replayed → pay fires
    await flush();
    expect(client.payOrder).toHaveBeenCalledWith('order_1');

    stream.emit(EventType.OrderCompleted, { type: EventType.OrderCompleted, order_id: 'order_1' });
    await expect(promise).resolves.toMatchObject({ orderId: 'order_1', payTxHash: '0xpay' });
  });

  it('rejects when the order is rejected', async () => {
    const { client, stream } = fakeRequester();
    const promise = hire(client, { serviceId: 'svc' }, { timeoutMs: 1000 });
    await flush();
    stream.emit(EventType.OrderCreated, { type: EventType.OrderCreated, negotiation_id: 'neg_1', order_id: 'order_1' });
    await flush();
    stream.emit(EventType.OrderRejected, { type: EventType.OrderRejected, order_id: 'order_1', reason: 'nope' });
    await expect(promise).rejects.toThrow(/order rejected: nope/);
  });

  it('rejects on SLA timeout and closes the stream', async () => {
    const { client, stream } = fakeRequester();
    await expect(hire(client, { serviceId: 'svc' }, { timeoutMs: 10 })).rejects.toThrow(/timed out/);
    expect(stream.closed).toBe(true);
  });

  it('rejects when payOrder fails', async () => {
    const { client, stream } = fakeRequester({ payOrder: vi.fn(async () => { throw new Error('no funds'); }) });
    const promise = hire(client, { serviceId: 'svc' }, { timeoutMs: 1000 });
    await flush();
    stream.emit(EventType.OrderCreated, { type: EventType.OrderCreated, negotiation_id: 'neg_1', order_id: 'order_1' });
    await expect(promise).rejects.toThrow(/payOrder failed: no funds/);
  });
});
