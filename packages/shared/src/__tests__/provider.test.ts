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

  it('stop() closes the stream', async () => {
    const { client, stream } = fakeProvider();
    const handle = await serve(client, async () => ({ deliverableText: 'x' }), silent);
    handle.stop();
    expect(stream.closed).toBe(true);
  });
});
