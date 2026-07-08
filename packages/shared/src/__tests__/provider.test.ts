import { describe, it, expect, vi } from 'vitest';
import { EventType } from '@croo-network/sdk';
import { serve } from '../provider.js';
import type { ProviderClient } from '../caps.js';
import { FakeStream, flush } from './fakeStream.js';

const silent = { info: () => {}, error: () => {} };

function fakeProvider(overrides: Partial<ProviderClient> = {}) {
  const stream = new FakeStream();
  const client: ProviderClient = {
    connectWebSocket: async () => stream,
    getNegotiation: async (id) => ({ negotiationId: id, serviceId: 'svc', requirements: '{"task":"x"}' }),
    acceptNegotiation: async () => ({ order: { orderId: 'order_1' } }),
    deliverOrder: vi.fn(async () => ({})),
    rejectOrder: vi.fn(async () => {}),
    ...overrides,
  };
  return { client, stream };
}

describe('serve (provider loop)', () => {
  it('accepts a negotiation, then delivers the handler result on payment', async () => {
    const { client, stream } = fakeProvider();
    const handler = vi.fn(async () => ({ deliverableText: '{"answer":42}' }));

    await serve(client, handler, silent);
    stream.emit(EventType.NegotiationCreated, { type: EventType.NegotiationCreated, negotiation_id: 'neg_1' });
    await flush();
    stream.emit(EventType.OrderPaid, { type: EventType.OrderPaid, order_id: 'order_1' });
    await flush();

    expect(handler).toHaveBeenCalledWith({ orderId: 'order_1', serviceId: 'svc', requirements: '{"task":"x"}' });
    expect(client.deliverOrder).toHaveBeenCalledWith('order_1', {
      deliverableType: 'text',
      deliverableText: '{"answer":42}',
    });
  });

  it('rejects the order (not crash) when the handler throws', async () => {
    const { client, stream } = fakeProvider();
    const handler = vi.fn(async () => {
      throw new Error('boom');
    });

    await serve(client, handler, silent);
    stream.emit(EventType.NegotiationCreated, { type: EventType.NegotiationCreated, negotiation_id: 'neg_1' });
    await flush();
    stream.emit(EventType.OrderPaid, { type: EventType.OrderPaid, order_id: 'order_1' });
    await flush();

    expect(client.deliverOrder).not.toHaveBeenCalled();
    expect(client.rejectOrder).toHaveBeenCalledWith('order_1', 'boom');
  });

  it('ignores an OrderPaid for an unknown order', async () => {
    const { client, stream } = fakeProvider();
    const handler = vi.fn(async () => ({ deliverableText: 'x' }));
    await serve(client, handler, silent);
    stream.emit(EventType.OrderPaid, { type: EventType.OrderPaid, order_id: 'ghost' });
    await flush();
    expect(handler).not.toHaveBeenCalled();
  });

  it('retries a failed reject on the sweep until it lands, then stops', async () => {
    vi.useFakeTimers();
    try {
      const rejectOrder = vi.fn(async () => {
        throw new Error('connect timeout');
      });
      const { client, stream } = fakeProvider({
        rejectOrder,
        listNegotiations: async () => [],
        listOrders: async () => [],
      });
      const handler = vi.fn(async () => {
        throw new Error('boom');
      });

      const handle = await serve(client, handler, silent);
      stream.emit(EventType.NegotiationCreated, { type: EventType.NegotiationCreated, negotiation_id: 'neg_1' });
      await vi.advanceTimersByTimeAsync(0);
      stream.emit(EventType.OrderPaid, { type: EventType.OrderPaid, order_id: 'order_1' });
      await vi.advanceTimersByTimeAsync(0);
      expect(rejectOrder).toHaveBeenCalledTimes(1); // immediate reject failed on the dead connection

      rejectOrder.mockImplementation(async () => {}); // network is back
      await vi.advanceTimersByTimeAsync(30_000); // next sweep retries the reject
      expect(rejectOrder).toHaveBeenCalledTimes(2);
      expect(rejectOrder).toHaveBeenLastCalledWith('order_1', 'boom');

      await vi.advanceTimersByTimeAsync(30_000); // landed rejects are not re-sent
      expect(rejectOrder).toHaveBeenCalledTimes(2);
      handle.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('drops a failed reject once the order is no longer paid (expired/settled)', async () => {
    vi.useFakeTimers();
    try {
      const rejectOrder = vi.fn(async () => {
        throw new Error('connect timeout');
      });
      const { client, stream } = fakeProvider({
        rejectOrder,
        listNegotiations: async () => [],
        listOrders: async () => [],
        getOrder: async (orderId) => ({ orderId, status: 'expired', price: '0' }),
      });
      const handler = vi.fn(async () => {
        throw new Error('boom');
      });

      const handle = await serve(client, handler, silent);
      stream.emit(EventType.NegotiationCreated, { type: EventType.NegotiationCreated, negotiation_id: 'neg_1' });
      await vi.advanceTimersByTimeAsync(0);
      stream.emit(EventType.OrderPaid, { type: EventType.OrderPaid, order_id: 'order_1' });
      await vi.advanceTimersByTimeAsync(0);
      expect(rejectOrder).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(30_000); // retry fails, but the order already expired → dropped
      expect(rejectOrder).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(30_000); // no further retries
      expect(rejectOrder).toHaveBeenCalledTimes(2);
      handle.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries a failed deliver on the sweep instead of rejecting the finished work', async () => {
    vi.useFakeTimers();
    try {
      const deliverOrder = vi.fn(async () => {
        throw new Error('connect timeout');
      });
      const rejectOrder = vi.fn(async () => {});
      const { client, stream } = fakeProvider({
        deliverOrder,
        rejectOrder,
        listNegotiations: async () => [],
        listOrders: async () => [],
      });
      const handler = vi.fn(async () => ({ deliverableText: 'the dossier' }));

      const handle = await serve(client, handler, silent);
      stream.emit(EventType.NegotiationCreated, { type: EventType.NegotiationCreated, negotiation_id: 'neg_1' });
      await vi.advanceTimersByTimeAsync(0);
      stream.emit(EventType.OrderPaid, { type: EventType.OrderPaid, order_id: 'order_1' });
      await vi.advanceTimersByTimeAsync(0);
      expect(deliverOrder).toHaveBeenCalledTimes(1); // failed on the dead connection
      expect(rejectOrder).not.toHaveBeenCalled(); // finished work must never be rejected

      deliverOrder.mockImplementation(async () => ({})); // network is back
      await vi.advanceTimersByTimeAsync(30_000); // next sweep retries the delivery
      expect(deliverOrder).toHaveBeenCalledTimes(2);
      expect(deliverOrder).toHaveBeenLastCalledWith('order_1', { deliverableType: 'text', deliverableText: 'the dossier' });
      expect(rejectOrder).not.toHaveBeenCalled();

      await vi.advanceTimersByTimeAsync(30_000); // landed deliveries are not re-sent
      expect(deliverOrder).toHaveBeenCalledTimes(2);
      handle.stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('recovers a paid order it has no pending job for (provider restarted after accepting)', async () => {
    vi.useFakeTimers();
    try {
      // Fresh process: pending map is empty, but the sweep finds a paid order.
      const { client, stream } = fakeProvider({
        listNegotiations: async () => [],
        listOrders: async () => [{ orderId: 'order_1', negotiationId: 'neg_1', serviceId: 'svc', status: 'paid' }],
      });
      const handler = vi.fn(async () => ({ deliverableText: 'rebuilt result' }));

      const handle = await serve(client, handler, silent);
      await vi.advanceTimersByTimeAsync(0); // initial sweep rebuilds the job from the negotiation
      expect(handler).toHaveBeenCalledWith({ orderId: 'order_1', serviceId: 'svc', requirements: '{"task":"x"}' });
      expect(client.deliverOrder).toHaveBeenCalledWith('order_1', {
        deliverableType: 'text',
        deliverableText: 'rebuilt result',
      });

      await vi.advanceTimersByTimeAsync(30_000); // later sweeps don't double-fulfill
      expect(handler).toHaveBeenCalledTimes(1);
      handle.stop();
      stream.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it('stop() closes the stream', async () => {
    const { client, stream } = fakeProvider();
    const handle = await serve(client, async () => ({ deliverableText: 'x' }), silent);
    handle.stop();
    expect(stream.closed).toBe(true);
  });
});
