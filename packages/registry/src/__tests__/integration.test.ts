import { describe, it, expect, afterEach } from 'vitest';
import type { Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { RegistryClient } from '@guild/shared';
import { ServiceStore, MemoryBackend } from '../store.js';
import { createRouter } from '../router.js';
import { startServer } from '../server.js';

let server: Server | undefined;

afterEach(() => {
  server?.close();
  server = undefined;
});

async function boot(): Promise<RegistryClient> {
  const store = new ServiceStore(new MemoryBackend());
  await store.load();
  server = await startServer(createRouter(store), 0); // ephemeral port
  const { port } = server.address() as AddressInfo;
  return new RegistryClient(`http://127.0.0.1:${port}`);
}

const registration = {
  serviceId: 'svc_1',
  agentId: 'agent_1',
  name: 'Token Dossier',
  description: 'Deep token research',
  tags: ['research', 'defi'],
  price: '0.10',
  slaSec: 600,
  deliverableType: 'text' as const,
};

describe('Registry HTTP round-trip (server + RegistryClient)', () => {
  it('registers over HTTP and discovers the registered service', async () => {
    const client = await boot();

    const entry = await client.register(registration);
    expect(entry.serviceId).toBe('svc_1');
    expect(entry.registeredAt).toBeTruthy();

    const results = await client.discover({ tags: ['research'] });
    expect(results.map((r) => r.entry.serviceId)).toEqual(['svc_1']);

    const health = await client.health();
    expect(health).toMatchObject({ ok: true, count: 1 });
  });

  it('surfaces a validation error from the server as a thrown error', async () => {
    const client = await boot();
    await expect(client.register({ ...registration, slaSec: 1 })).rejects.toThrow(/register failed \(400\)/);
  });
});
