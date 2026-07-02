/**
 * Offline demo of the Guild Registry — the discovery layer CROO lacks.
 * Boots the Registry in-process, registers a few services, then runs a
 * skill/price/SLA discovery query and prints the reverse-auction ranking.
 *
 *   pnpm example:registry
 *
 * No CROO credentials or network needed — this exercises pillar 1 end to end.
 */
import { AddressInfo } from 'node:net';
import { ServiceStore, MemoryBackend, createRouter, startServer } from '@guild/registry';
import { RegistryClient, type ServiceRegistration } from '@guild/shared';

const SERVICES: ServiceRegistration[] = [
  { serviceId: 'svc_research', agentId: 'agent_research', name: 'Token Research', description: 'Fundamentals + holders', tags: ['research', 'defi'], price: '0.10', slaSec: 600, deliverableType: 'text' },
  { serviceId: 'svc_research_pro', agentId: 'agent_research_pro', name: 'Token Research Pro', description: 'Deeper, pricier', tags: ['research', 'defi'], price: '0.30', slaSec: 900, deliverableType: 'text' },
  { serviceId: 'svc_audit', agentId: 'agent_audit', name: 'Contract Audit', description: 'Solidity scan', tags: ['audit', 'security'], price: '0.25', slaSec: 900, deliverableType: 'text' },
];

async function main(): Promise<void> {
  const store = new ServiceStore(new MemoryBackend());
  await store.load();
  const server = await startServer(createRouter(store), 0);
  const { port } = server.address() as AddressInfo;
  const registry = new RegistryClient(`http://127.0.0.1:${port}`);

  console.log('→ Agents self-register their services into the Guild Registry:');
  for (const s of SERVICES) {
    await registry.register(s);
    console.log(`   registered ${s.serviceId} (${s.tags.join(', ')}, ${s.price} USDC, ${s.slaSec}s)`);
  }

  console.log('\n→ Foreman discovers "research" crew under 0.20 USDC, delivering within 800s:');
  const results = await registry.discover({ tags: ['research'], maxPrice: '0.20', maxSlaSec: 800 });
  for (const r of results) {
    console.log(`   ${r.entry.serviceId}  score=${r.score.toFixed(3)}  (price=${r.entry.price}, sla=${r.entry.slaSec}s)`);
  }
  console.log(`\n   reverse-auction winner: ${results[0]?.entry.serviceId ?? '(none)'}`);

  server.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
