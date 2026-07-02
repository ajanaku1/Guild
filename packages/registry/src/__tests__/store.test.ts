import { describe, it, expect } from 'vitest';
import { ServiceStore, MemoryBackend } from '../store.js';
import type { ServiceEntry } from '@guild/shared';

function entry(id: string): ServiceEntry {
  return {
    serviceId: id,
    agentId: 'agent_' + id,
    name: id,
    description: 'd',
    tags: ['research'],
    price: '0.10',
    slaSec: 600,
    deliverableType: 'text',
    completionRate: 0.9,
    registeredAt: '2026-07-01T00:00:00Z',
  };
}

describe('ServiceStore', () => {
  it('upserts by serviceId (re-register replaces, does not duplicate)', async () => {
    const store = new ServiceStore(new MemoryBackend());
    await store.load();
    store.upsert(entry('a'));
    store.upsert({ ...entry('a'), price: '0.20' });
    expect(store.all()).toHaveLength(1);
    expect(store.get('a')?.price).toBe('0.20');
  });

  it('loads previously persisted entries from its backend', async () => {
    const backend = new MemoryBackend();
    const first = new ServiceStore(backend);
    await first.load();
    first.upsert(entry('a'));
    await first.save();

    const second = new ServiceStore(backend);
    await second.load();
    expect(second.all()).toHaveLength(1);
    expect(second.get('a')?.serviceId).toBe('a');
  });

  it('tolerates an empty/corrupt backend by starting empty', async () => {
    const backend = new MemoryBackend('not json {');
    const store = new ServiceStore(backend);
    await store.load();
    expect(store.all()).toEqual([]);
  });

  it('drops malformed persisted entries so one bad record cannot poison the pool', async () => {
    const payload = JSON.stringify([entry('good'), { serviceId: 'bad', slaSec: 'oops' }]);
    const store = new ServiceStore(new MemoryBackend(payload));
    await store.load();
    expect(store.all().map((e) => e.serviceId)).toEqual(['good']);
  });

  it('removes an entry and reports whether it existed', async () => {
    const store = new ServiceStore(new MemoryBackend());
    await store.load();
    store.upsert(entry('a'));
    expect(store.remove('a')).toBe(true);
    expect(store.remove('a')).toBe(false);
    expect(store.all()).toEqual([]);
  });
});
