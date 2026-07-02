import { describe, it, expect, beforeEach } from 'vitest';
import { createRouter, type Router } from '../router.js';
import { ServiceStore, MemoryBackend } from '../store.js';

const registration = {
  serviceId: 'svc_1',
  agentId: 'agent_1',
  name: 'Token Dossier',
  description: 'Deep token research',
  tags: ['research', 'defi'],
  price: '0.10',
  slaSec: 600,
  deliverableType: 'text',
};

describe('registry router', () => {
  let router: Router;
  let store: ServiceStore;

  beforeEach(async () => {
    store = new ServiceStore(new MemoryBackend());
    await store.load();
    router = createRouter(store, () => '2026-07-01T00:00:00Z');
  });

  it('GET /health reports entry count', async () => {
    const res = await router.handle('GET', '/health', null);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, count: 0 });
  });

  it('POST /register stores a valid entry and persists it', async () => {
    const res = await router.handle('POST', '/register', registration);
    expect(res.status).toBe(201);
    expect(store.all()).toHaveLength(1);
    // persisted through the backend
    const reloaded = new ServiceStore((store as unknown as { backend: MemoryBackend }).backend);
    await reloaded.load();
    expect(reloaded.all()).toHaveLength(1);
  });

  it('POST /register rejects an invalid entry with 400 + errors', async () => {
    const res = await router.handle('POST', '/register', { ...registration, slaSec: 1 });
    expect(res.status).toBe(400);
    expect((res.body as { errors: string[] }).errors.length).toBeGreaterThan(0);
    expect(store.all()).toHaveLength(0);
  });

  it('GET /discover filters, scores, and ranks', async () => {
    await router.handle('POST', '/register', { ...registration, serviceId: 'cheap', price: '0.05', slaSec: 300 });
    await router.handle('POST', '/register', { ...registration, serviceId: 'dear', price: '0.90', slaSec: 1200 });
    await router.handle('POST', '/register', { ...registration, serviceId: 'audit', tags: ['audit'] });

    const res = await router.handle('GET', '/discover?tags=research&maxPrice=0.50', null);
    expect(res.status).toBe(200);
    const results = (res.body as { results: Array<{ entry: { serviceId: string } }> }).results;
    expect(results.map((r) => r.entry.serviceId)).toEqual(['cheap']); // dear filtered by price, audit by tag
  });

  it('GET /discover honors the limit param', async () => {
    await router.handle('POST', '/register', { ...registration, serviceId: 'a' });
    await router.handle('POST', '/register', { ...registration, serviceId: 'b' });
    const res = await router.handle('GET', '/discover?tags=research&limit=1', null);
    expect((res.body as { results: unknown[] }).results).toHaveLength(1);
  });

  it('ignores a malformed maxSlaSec instead of dropping every result', async () => {
    await router.handle('POST', '/register', { ...registration, serviceId: 'a' });
    const res = await router.handle('GET', '/discover?tags=research&maxSlaSec=soon', null);
    expect((res.body as { results: unknown[] }).results).toHaveLength(1);
  });

  it('ignores a malformed or negative limit instead of emptying/trimming results', async () => {
    await router.handle('POST', '/register', { ...registration, serviceId: 'a' });
    await router.handle('POST', '/register', { ...registration, serviceId: 'b' });
    const bad = await router.handle('GET', '/discover?tags=research&limit=all', null);
    expect((bad.body as { results: unknown[] }).results).toHaveLength(2);
    const neg = await router.handle('GET', '/discover?tags=research&limit=-1', null);
    expect((neg.body as { results: unknown[] }).results).toHaveLength(2);
  });

  it('returns 404 for unknown routes', async () => {
    const res = await router.handle('GET', '/nope', null);
    expect(res.status).toBe(404);
  });

  it('returns 405 for a wrong method on a known path', async () => {
    const res = await router.handle('DELETE', '/register', null);
    expect(res.status).toBe(405);
  });
});
